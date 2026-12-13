import { gunzipSync } from "node:zlib"
import * as Base64 from "effect/encoding/Base64"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type { Font, VectorImage } from "./assets.ts"
import * as Native from "../internal/native.ts"

// Imported vector artwork, parsed once with usvg and recorded directly into a reusable Skia
// picture. The film's own fonts are applied before parsing, embedded SVGs are validated and
// rewritten in place, and what usvg would drop silently is refused instead.

const ErrorKind = Schema.Literals(["unreadable", "unsupported"])

/** A native `PreparedSvg` handle returned by the addon, decoded at the boundary. */
const NativePrepared = Schema.Struct({
  width: Schema.Finite,
  height: Schema.Finite,
  linked: Schema.Array(Schema.String),
  hasDrawn: Schema.Boolean,
  imageErrorKind: Schema.NullishOr(ErrorKind),
  imageErrorDetail: Schema.NullishOr(Schema.String),
})
type NativePrepared = typeof NativePrepared.Type
const decodePrepared = Schema.decodeUnknownSync(NativePrepared)
const decodeCount = Schema.decodeUnknownSync(Schema.Int)
const decodeExports = Schema.decodeUnknownEffect(
  Schema.Struct({
    prepareSvg: Schema.declare(Predicate.isFunction),
    countSvgPaths: Schema.declare(Predicate.isFunction),
  }),
)

type PrepareSvg = (
  text: string,
  files: ReadonlyArray<string>,
  aliases: ReadonlyArray<string>,
) => Result.Result<NativePrepared & { readonly handle: unknown }, string>
type CountSvgPaths = (text: string) => Result.Result<number, string>

interface Usvg {
  readonly prepare: PrepareSvg
  readonly countPaths: CountSvgPaths
}

const textOf = (cause: unknown) =>
  Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message) ? cause.message : String(cause)

// The addon opens once a process; what fails to open it, or an addon without `prepareSvg`, is why.
const usvg = Native.open.pipe(
  Effect.flatMap(({ exports }) => decodeExports(exports)),
  Effect.map(({ prepareSvg, countSvgPaths }): Usvg => ({
    prepare: (text, files, aliases) =>
      Result.try({
        try: () => {
          const handle: unknown = Reflect.apply(prepareSvg, undefined, [text, files, aliases])
          return { ...decodePrepared(handle), handle }
        },
        catch: textOf,
      }),
    countPaths: (text) =>
      Result.try({ try: () => decodeCount(Reflect.apply(countSvgPaths, undefined, [text])), catch: textOf }),
  })),
  Effect.mapError((cause): Problem => ({
    kind: "unreadable",
    detail: `Skia, which reads SVG files, doesn't load here (${textOf(cause)}): run corte doctor`,
  })),
)

// Enumerable symbol property so shallow copies (`{ ...image }`) preserve the prepared handle.
const preparedSymbol = Symbol.for("corte-video/internal/Vector/prepared")

/** Attaches a prepared native vector handle to a loaded `VectorImage`. */
export const attachPrepared = (image: VectorImage, handle: unknown): VectorImage =>
  Object.defineProperty(image, preparedSymbol, { value: handle, enumerable: true })

/** Retrieves the prepared native vector handle attached to a loaded `VectorImage`. */
export const preparedOf = (image: VectorImage): unknown =>
  Predicate.hasProperty(image, preparedSymbol) ? image[preparedSymbol] : undefined

/** A prepared SVG asset: its intrinsic size, missing font families, and native Skia picture handle. */
export interface Vector {
  /** Its size, its root's `width` and `height`, or its viewBox's. */
  readonly width: number
  readonly height: number
  /** The font families its text asks for that none of its available faces matches: drawn in the default. */
  readonly missingFonts: ReadonlyArray<string>
  /** Opaque native `PreparedSvg` instance for `SkiaRasterizer.addVector`. */
  readonly handle: unknown
}

/**
 * Whether an SVG has text to set: a `<text>` of any prefix with something in it, outside comments.
 * A CDATA section is text, never elements: what it holds counts as the characters it is. A `>` in a
 * quoted attribute doesn't end the tag.
 */
export const textIn = (text: string): boolean =>
  /<(?:[\w.-]+:)?text\b(?:[^>"']|"[^"]*"|'[^']*')*(?<!\/)>(?!\s*<\/(?:[\w.-]+:)?text\s*>)/.test(
    // Read from the start, as a parser does: a comment in a CDATA section is characters, and a CDATA
    // section in a comment is commentary.
    text.replaceAll(/<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, characters: string | undefined) =>
      characters === undefined ? "" : characters.replaceAll("<", "&lt;"),
    ),
  )

// A <text>, its tag's prefix and its attributes; and of those, the ones that decide whether it's
// drawn at all, whatever paints it: what refers to it, what a style sheet picks it by, and `display`.
const textElement = /<((?:[\w.-]+:)?)text\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?<!\/)>[\s\S]*?<\/\1text\s*>/g
const deciding = /\s(?:id|class|display|systemLanguage|requiredFeatures|requiredExtensions)\s*=\s*(?:"[^"]*"|'[^']*')/g
const inlineDisplay = /(?:^|;)\s*(display\s*:[^;]*)/i

/** How many shapes usvg produces for an SVG, with no fonts; undefined when it can't read it. */
const shapesIn = (countPaths: CountSvgPaths, text: string) => Result.getOrUndefined(countPaths(text))

// Shapes that can stand in for text wherever it can be, a clip path included, with what draws each.
const standIns = [
  ["rect", 'width="1" height="1"'],
  ["circle", 'r="1"'],
  ["ellipse", 'rx="1" ry="1"'],
  ["polygon", 'points="0,0 1,0 1,1"'],
  ["path", 'd="M0 0h1v1z"'],
] as const
const styleSheet = /<(?:[\w.-]+:)?style\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/(?:[\w.-]+:)?style\s*>/g

/**
 * Whether usvg draws any of an SVG's text: with no font, the text it draws and the text it leaves out
 * (in `<defs>` and never used, under `display="none"`, hidden by CSS) both come back as nothing, so
 * each `<text>` stands in as a shape that needs no font, keeping what decides whether it's drawn
 * (its id, its class, its `display` and conditions) and painted whatever paints the text or its
 * spans, and the shapes usvg produces are the text it draws. Its style sheets pick the stand-in
 * as they pick the text, by class, id and place, and the shape is one they don't name, so no rule
 * for that kind of shape hides it. A sheet that could tell the two apart, by naming text, by an
 * attribute, by `:not()` or by `*-of-type`, every shape named, or an SVG usvg can't read: the text
 * is taken to be drawn.
 */
const showsText = (countPaths: CountSvgPaths, text: string): boolean => {
  const sheets = [...text.matchAll(styleSheet)].map(([, sheet = ""]) => sheet).join("\n")
  if (/(?<![\w-])(?:text|tspan|textPath)(?![\w-])|\[|:not\(|-of-type/i.test(sheets)) return true
  const standIn = standIns.find(([name]) => !new RegExp(`(?<![\\w-])${name}(?![\\w-])`, "i").test(sheets))
  if (standIn === undefined) return true
  const [shape, drawn] = standIn
  const without = shapesIn(countPaths, text)
  const standing = shapesIn(
    countPaths,
    text.replaceAll(textElement, (_, prefix: string, attributes: string) => {
      const kept = [...attributes.matchAll(deciding)].map(([attribute]) => attribute).join("")
      const style = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attributes)
      const display = inlineDisplay.exec(style?.[1] ?? style?.[2] ?? "")?.[1]
      const painted = `${display === undefined ? "" : `${display};`}fill:#000;stroke:none;visibility:visible;opacity:1`
      return `<${prefix}${shape}${kept} style="${painted.replaceAll('"', "'")}" ${drawn}/>`
    }),
  )
  return without === undefined || standing === undefined || standing > without
}

/** The fonts an SVG's text is drawn with: the film's own, never the machine's. */
interface Fonts {
  readonly keys: ReadonlyMap<string, string>
  readonly families: ReadonlySet<string>
}

// Families CSS names by what they look like, which fall back to the default font as they should.
const generic = /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|emoji|math|fangsong)$/i
/**
 * A font family as CSS reads it: bare when each of its words is a CSS identifier, quoted otherwise.
 * A word such as the `2P` of "Press Start 2P" can't stand bare, and a renderer that reads CSS by the
 * letter, as usvg does, drops the whole family for its fallback.
 */
const cssFamily = (name: string, quote = "'"): string =>
  name.split(" ").every((word) => /^-?[\p{L}_][\p{L}\p{N}_-]*$/u.test(word)) ? name : `${quote}${name}${quote}`

// What CSS lets any property take, a family's included: it says where the value comes from, not a font.
const cssWide = /^(?:inherit|initial|unset|revert|revert-layer)$/i

// A CSS family list: names bare or quoted, in a `style` attribute (`&quot;`) or a `<style>`, up to the
// end of its declaration.
const cssList = String.raw`((?:&quot;[^&;]*&quot;|'[^']*'|"[^"]*"|[^;"'}<])+)`
// A font size in the `font` shorthand: a length, a percentage or a keyword, never a bare number,
// which is a weight there.
const cssSize = String.raw`(?:[\d.]+(?:[a-z]+|%)|0|(?:xx?-|xxx-)?(?:small|large)|medium|larger|smaller)(?![\w-])`
// In CSS: a `font-family` declaration, or the `font` shorthand: its style, variant, weight and
// stretch, its size, its line height and its family list.
const cssFamilies = new RegExp(
  [
    String.raw`(font-family\s*:\s*)${cssList}`,
    String.raw`(?<![\w-])font\s*:\s*((?:[^;"'}<]*?\s)?)(${cssSize})(?:\s*\/\s*([\d.]+[a-z%]*))?\s+${cssList}`,
  ].join("|"),
  "gi",
)
// What the words before the shorthand's size set; `normal` leaves its longhand at its initial value.
const shorthandWord = (word: string) =>
  /^(?:italic|oblique)$/i.test(word)
    ? (["font-style", word] as const)
    : /^small-caps$/i.test(word)
      ? (["font-variant", word] as const)
      : /^(?:bold|bolder|lighter|\d+)$/i.test(word)
        ? (["font-weight", word] as const)
        : /condensed|expanded/i.test(word)
          ? (["font-stretch", word] as const)
          : undefined
// What the shorthand sets that it doesn't say, as CSS does: each back to its initial value.
const shorthandInitial = ["font-style", "font-variant", "font-weight", "font-stretch", "line-height"] as const
// In a tag: a `font-family` attribute, in either quotes, and a `style` attribute.
const familyAttributes = /((?<![\w-])font-family\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi
const styleAttributes = /((?<![\w-])style\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi
// What's styled: a `<style>` sheet's contents, and each tag; never the text an SVG shows.
const sheets = /(<(?:[\w.-]+:)?style\b[^>]*>)([\s\S]*?)(<\/(?:[\w.-]+:)?style>)/gi
const tags = /<[A-Za-z][^<>]*>/g
// A sheet's rules, outside any block they're nested in: what they select, and their declarations.
const rules = /([^{}]*)\{([^{}]*)\}/g
// The elements whose font draws text: the text itself, and what holds it and passes its font down.
const textual = new Set(["text", "tspan", "textpath", "svg", "g", "a", "switch", "symbol", "use"])
// Its local name: an element may carry a namespace's prefix (`<ns0:text>`), as Python's ElementTree writes it.
const nameOf = (tag: string) => /^<(?:[\w.-]+:)?([A-Za-z][\w.-]*)/.exec(tag)?.[1]?.toLowerCase() ?? ""

/**
 * An SVG's text with each font family it names by a film's key renamed to that font's face,
 * and the families it asks for that are neither a key nor a face: the first named in each list
 * that has none, generic families aside. Only its styling is read, in its tags' attributes and its
 * style sheets, so text it shows that looks like CSS stays as it is.
 */
const withFonts = (text: string, fonts: Fonts) => {
  const { keys, families: faces } = fonts
  const missing = new Set<string>()
  const drawsText = textIn(text)
  // The classes and ids its elements carry, for a rule to apply to.
  const classes = new Set(
    [...text.matchAll(/(?<![\w-])class\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].flatMap(([, double, single]) =>
      (double ?? single ?? "").split(/\s+/),
    ),
  )
  const ids = new Set(
    [...text.matchAll(/(?<![\w-])id\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map(
      ([, double, single]) => double ?? single ?? "",
    ),
  )
  // Whether a rule can style text: one of its selectors ends on an element that draws or holds text,
  // or any element, with classes and an id the SVG uses. `@font-face` names a family; it asks for none.
  const stylesText = (selector: string) =>
    !/^\s*@font-face/i.test(selector) &&
    selector.split(",").some((part) => {
      const last =
        part
          .trim()
          .split(/[\s>+~]+/)
          .at(-1) ?? ""
      const element = /^[A-Za-z][\w-]*/.exec(last)?.[0]?.toLowerCase()
      return (
        (element === undefined || textual.has(element)) &&
        [...last.matchAll(/\.([\w-]+)/g)].every(([, name = ""]) => classes.has(name)) &&
        [...last.matchAll(/#([\w-]+)/g)].every(([, name = ""]) => ids.has(name))
      )
    })
  // A family list renamed, its `!important` kept after it; names that need quotes take `quote`, the
  // one the attribute around them doesn't. Only a list that styles text asks for a font.
  const rewrite = (list: string, quote = "'", styles = true) => {
    const [, families = "", priority = ""] = /^([\s\S]*?)(\s*!\s*important\s*)?$/i.exec(list) ?? []
    const names = families.split(",").map((name) => name.trim().replaceAll(/^["']|["']$|&quot;/g, ""))
    const named = names.map((name) => keys.get(name.toLowerCase()) ?? name)
    const asked = names.filter((name) => name !== "" && !generic.test(name) && !cssWide.test(name))
    if (
      asked.length > 0 &&
      !names.some((name) => keys.has(name.toLowerCase()) || faces.has(name.toLowerCase())) &&
      drawsText &&
      styles
    ) {
      missing.add(asked[0] ?? "")
    }
    const listed = named.map((name) => cssFamily(name, quote))
    return `${listed.join(", ")}${priority}`
  }
  // The `font` shorthand, which usvg doesn't read, is written out as the longhands it stands for,
  // those it doesn't say back to `normal`, so it overrides a shorthand or a font before it.
  const css = (declarations: string, quote = "'", styles = true) =>
    declarations.replaceAll(cssFamilies, (_whole: string, ...groups: Array<string | undefined>) => {
      const [lead, list, words, size, lineHeight, families] = groups
      if (lead !== undefined) return `${lead}${rewrite(list ?? "", quote, styles)}`
      // Its priority, if it has one, is each longhand's.
      const [, named = "", priority = ""] = /^([\s\S]*?)(\s*!\s*important\s*)?$/i.exec(families ?? "") ?? []
      const said = new Map<string, string>(shorthandInitial.map((property) => [property, "normal"]))
      for (const word of (words ?? "").split(/\s+/)) {
        const [property, value] = shorthandWord(word) ?? []
        if (property !== undefined && value !== undefined) said.set(property, value)
      }
      if (lineHeight !== undefined) said.set("line-height", lineHeight)
      return [
        ...[...said].map(([property, value]) => `${property}:${value}`),
        `font-size:${size ?? ""}`,
        `font-family:${rewrite(named, quote, styles)}`,
      ]
        .map((declaration) => `${declaration}${priority}`)
        .join(";")
    })
  const sheet = (rulesOf: string) =>
    rulesOf.replaceAll(
      rules,
      (_whole: string, selector: string, declarations: string) =>
        `${selector}{${css(declarations, "'", stylesText(selector))}}`,
    )
  const quoted = (
    before: string,
    double: string | undefined,
    single: string | undefined,
    as: (value: string, quote: string) => string,
  ) => (double === undefined ? `${before}'${as(single ?? "", '"')}'` : `${before}"${as(double, "'")}"`)
  const written = text
    .replaceAll(
      sheets,
      (_whole: string, open: string, rulesOf: string, close: string) => `${open}${sheet(rulesOf)}${close}`,
    )
    .replaceAll(tags, (tag) => {
      // A rectangle's font draws nothing, nor does anything else's that holds no text.
      const styles = textual.has(nameOf(tag))
      return tag
        .replaceAll(familyAttributes, (_whole: string, before: string, double?: string, single?: string) =>
          quoted(before, double, single, (list, quote) => rewrite(list, quote, styles)),
        )
        .replaceAll(styleAttributes, (_whole: string, before: string, double?: string, single?: string) =>
          quoted(before, double, single, (declarations, quote) => css(declarations, quote, styles)),
        )
    })
  return { text: written, missing }
}

/** Why an SVG can't be drawn: what kind of problem, and what it is, in words that say what to change. */
export interface Problem {
  /** `fontless`: it draws text, at any depth, and the film has no font to set it in. */
  readonly kind: "unreadable" | "linked" | "unsupported" | "dropped" | "sizeless" | "fontless"
  readonly detail: string
}

const problem = (kind: Problem["kind"], detail: string) => Effect.fail<Problem>({ kind, detail })

/** The text of a file that is an SVG, gzipped (`.svgz`) or not, or nothing. */
export const svgText = (bytes: Uint8Array): string | undefined => {
  const plain = bytes[0] === 0x1f && bytes[1] === 0x8b ? Result.try(() => gunzipSync(bytes)) : Result.succeed(bytes)
  if (Result.isFailure(plain)) return undefined
  const text = Result.try(() => new TextDecoder("utf-8", { fatal: true }).decode(plain.success))
  return Result.isSuccess(text) && /<(?:[\w.-]+:)?svg[\s>]/.test(text.success) ? text.success : undefined
}

const deepest = 4

// An href that embeds an SVG as data, matched outside comments and CDATA sections.
const commentOrCdataOrEmbeddedSvg =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|((?:[\w.-]+:)?href\s*=\s*)(["'])data:image\/svg\+xml;base64,\s*([^"']*)\2/g

const decodedSvg = (encoded: string) => {
  const bytes = Base64.decode(encoded.replaceAll(/\s/g, ""))
  return Result.isSuccess(bytes) ? svgText(bytes.success) : undefined
}

// What draws, in a source: when usvg produces nothing from one that has these, it dropped what it doesn't draw.
// A source's elements may carry a namespace's prefix (`<ns0:path>`), as Python's ElementTree writes them.
const drawn = /<(?:[\w.-]+:)?(?:path|rect|circle|ellipse|line|polyline|polygon|text|image|use)\b/g
const count = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].length

const emptySvgHref = `data:image/svg+xml;base64,${Base64.encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')}`
const probeSvgHref = `data:image/svg+xml;base64,${Base64.encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>')}`

/** Whether usvg draws an embedded SVG at `[start, end)` in `text` (not hidden or unused in `<defs>`). */
const showsEmbedded = (
  countPaths: CountSvgPaths,
  text: string,
  start: number,
  end: number,
  attribute: string,
  quote: string,
): boolean => {
  const replace = (href: string) => `${text.slice(0, start)}${attribute}${quote}${href}${quote}${text.slice(end)}`
  const without = shapesIn(countPaths, replace(emptySvgHref))
  const standing = shapesIn(countPaths, replace(probeSvgHref))
  return without === undefined || standing === undefined || standing > without
}

/**
 * Validates and rewrites an SVG (and any visible SVGs it embeds as `data:image/svg+xml`) before
 * parsing: applies the film's font keys and `font` shorthands, records missing font families, and
 * refuses `<foreignObject>` or external image links.
 */
const preprocess = Effect.fnUntraced(function* (
  countPaths: CountSvgPaths,
  source: string,
  fonts: Fonts,
  missingFonts: Set<string>,
  depth: number,
): Effect.fn.Return<{ readonly text: string; readonly markup: string }, Problem> {
  // Checked here, for an SVG embedded in another too: with no font its text would draw as nothing.
  if (fonts.keys.size === 0 && textIn(source) && showsText(countPaths, source)) {
    return yield* problem("fontless", "it draws text")
  }
  const named = withFonts(source, fonts)
  for (const family of named.missing) missingFonts.add(family)
  const text = named.text
  // Its markup, without what is only text in it: comments and CDATA sections hold no element.
  const markup = text.replaceAll(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, "")
  if (/<(?:[\w.-]+:)?foreignObject\b/.test(markup)) {
    return yield* problem(
      "unsupported",
      "it has a <foreignObject>, HTML inside the SVG, which a film doesn't draw: draw that part as SVG, or export it as paths",
    )
  }
  // A picture it links to, by URL or by a path, rather than holds as data.
  const linked = [...markup.matchAll(/<(?:[\w.-]+:)?image\b[^>]*?\s(?:[\w.-]+:)?href\s*=\s*["']([^"']*)["']/g)].flatMap(
    ([, href = ""]) => (href.startsWith("data:") ? [] : [href]),
  )
  if (linked.length > 0) {
    const external = [...new Set(linked)]
    return yield* problem(
      "linked",
      `it links to ${external.map((href) => `"${href}"`).join(", ")}, which a film doesn't fetch: embed the picture in the SVG as data, or leave it out`,
    )
  }
  // Validate and rewrite visible embedded data:image/svg+xml pictures outside comments and CDATA.
  let rewritten = ""
  let last = 0
  for (const match of text.matchAll(commentOrCdataOrEmbeddedSvg)) {
    const [whole, attribute, quote, encoded] = match
    if (attribute === undefined || quote === undefined || encoded === undefined) continue
    if (!showsEmbedded(countPaths, text, match.index, match.index + whole.length, attribute, quote)) continue
    rewritten += text.slice(last, match.index)
    last = match.index + whole.length
    if (depth >= deepest) {
      return yield* problem("unsupported", `it embeds SVGs in SVGs more than ${deepest} deep`)
    }
    const inner = decodedSvg(encoded)
    if (inner === undefined) {
      return yield* problem("unreadable", "it embeds an SVG picture that isn't SVG")
    }
    const nested = yield* preprocess(countPaths, inner, fonts, missingFonts, depth + 1)
    rewritten += `${attribute}${quote}data:image/svg+xml;base64,${Base64.encode(nested.text)}${quote}`
  }
  rewritten += text.slice(last)
  // Verify embedded raster data URIs in markup have valid base64 (usvg silently skips invalid base64).
  for (const match of markup.matchAll(
    /<(?:[\w.-]+:)?image\b[^>]*?\s(?:[\w.-]+:)?href\s*=\s*(?:"(data:[^"]*)"|'(data:[^']*)')/g,
  )) {
    const href = match[1] ?? match[2] ?? ""
    const data = /^data:([\w+/.-]+);base64,\s*([\s\S]*)$/.exec(href)
    if (data === null) {
      return yield* problem("linked", `it embeds a picture it doesn't hold as data: "${href.slice(0, 40)}"`)
    }
    const [, type = "", encoded = ""] = data
    if (type !== "image/svg+xml" && Result.isFailure(Base64.decode(encoded.replaceAll(/\s/g, "")))) {
      return yield* problem("unreadable", `it embeds a ${type} picture that isn't base64`)
    }
  }
  return { text: rewritten, markup }
})

/**
 * Parses an SVG's text once into a prepared Skia picture, applying the image's fonts and refusing
 * external links, `<foreignObject>`, unreadable embedded pictures, or empty drawings.
 */
export const read = Effect.fnUntraced(function* (text: string, files: ReadonlyArray<Font>) {
  // usvg selects by family and CSS weight. Give each key its own family
  // while keeping the real family available for CSS weight selection.
  const keys = new Map<string, string>()
  const families = new Set(files.map(({ face }) => face.family.toLowerCase()))
  const aliases = []
  for (const [index, { name }] of files.entries()) {
    if (keys.has(name.toLowerCase())) {
      return yield* problem("unsupported", `two SVG fonts use "${name}" ignoring case. Give each font a distinct name`)
    }
    let alias = `CorteSvgFace${index}`
    while (families.has(alias.toLowerCase())) alias += "X"
    keys.set(name.toLowerCase(), alias)
    aliases.push(alias)
  }
  const fonts = { keys, families }
  const { prepare, countPaths } = yield* usvg
  const missingFonts = new Set<string>()
  const { text: ready, markup } = yield* preprocess(countPaths, text, fonts, missingFonts, 0)
  const parsed = prepare(
    ready,
    files.map(({ path }) => path),
    aliases,
  )
  if (Result.isFailure(parsed)) return yield* problem("unreadable", `it can't be read as SVG (${parsed.failure})`)
  const { width, height, linked, hasDrawn, imageErrorKind, imageErrorDetail, handle } = parsed.success
  if (linked.length > 0) {
    const external = [...new Set(linked)]
    return yield* problem(
      "linked",
      `it links to ${external.map((href) => `"${href}"`).join(", ")}, which a film doesn't fetch: embed the picture in the SVG as data, or leave it out`,
    )
  }
  if (
    imageErrorKind !== null &&
    imageErrorKind !== undefined &&
    imageErrorDetail !== null &&
    imageErrorDetail !== undefined
  ) {
    return yield* problem(imageErrorKind, imageErrorDetail)
  }
  if (!(width > 0 && height > 0)) {
    return yield* problem("sizeless", "it has no size: give its root a width and a height, or a viewBox")
  }
  // A source that draws something, of which usvg produced nothing, had what it doesn't draw.
  if (!hasDrawn && count(markup.replaceAll(/<(?:[\w.-]+:)?defs\b[\s\S]*?<\/(?:[\w.-]+:)?defs>/g, ""), drawn) > 0) {
    return yield* problem("dropped", "nothing of it draws: check it draws in a browser, or export it again")
  }
  const vector: Vector = { width, height, missingFonts: [...missingFonts], handle }
  return vector
})
