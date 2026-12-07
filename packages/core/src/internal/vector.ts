import { gunzipSync } from "node:zlib"
import * as Base64 from "effect/encoding/Base64"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import { imageSize } from "image-size"
import * as Native from "./native.ts"

// An SVG file, read as a picture to draw inside the frame's SVG: usvg, in corte's Skia addon, reads
// it and writes it back plain, its CSS applied, its shapes and text turned to paths with the film's
// fonts. Its ids are renumbered as its own, an SVG it embeds as a picture is drawn inline, and the
// pictures it embeds as data are kept apart, for Skia to give its own href: it doesn't draw a picture
// given as data. What usvg would leave out without a word, it refuses instead.

/** An SVG as usvg writes it back plain, its size, and the pictures it links to rather than holds. */
const Plain = Schema.Struct({
  svg: Schema.String,
  width: Schema.Finite,
  height: Schema.Finite,
  linked: Schema.Array(Schema.String),
})
type Plain = typeof Plain.Type
const decodePlain = Schema.decodeUnknownSync(Plain)
const decodeExports = Schema.decodeUnknownEffect(Schema.Struct({ readSvg: Schema.declare(Predicate.isFunction) }))

/** usvg reading an SVG with the fonts given, by path, and the family they fall back to; or why it can't. */
type Usvg = (text: string, files?: ReadonlyArray<string>, family?: string) => Result.Result<Plain, string>

const textOf = (cause: unknown) =>
  Predicate.hasProperty(cause, "message") && Predicate.isString(cause.message) ? cause.message : String(cause)

// The addon opens once a process; what fails to open it, or an addon without `readSvg`, is why.
const usvg = Native.open("corte-skia").pipe(
  Effect.flatMap(({ exports }) => decodeExports(exports)),
  Effect.map(
    ({ readSvg }): Usvg =>
      (text, files = [], family) =>
        Result.try({ try: () => decodePlain(Reflect.apply(readSvg, undefined, [text, files, family])), catch: textOf }),
  ),
  Effect.mapError((cause): Problem => ({
    kind: "unreadable",
    detail: `Skia, which reads SVG files, doesn't load here (${textOf(cause)}): run corte doctor`,
  })),
)

/** A picture an SVG embeds as data, kept apart from its markup. */
export interface Picture {
  readonly type: "image/png" | "image/jpeg" | "image/gif" | "image/webp"
  readonly bytes: Uint8Array
}

/** An SVG, plain, to draw inside another. */
export interface Vector {
  /** Its size, its root's `width` and `height`, or its viewBox's. */
  readonly width: number
  readonly height: number
  /** What its root holds, its own size and viewBox around it, with a placeholder for each picture's href. */
  readonly content: string
  /** The pictures it embeds, by the index its placeholders name. */
  readonly pictures: ReadonlyArray<Picture>
  /** The font families its text asks for that none of the film's fonts is: drawn in the default. */
  readonly missingFonts: ReadonlyArray<string>
}

const placeholder = (index: number) => `corte:picture:${index}`
const placeholders = /corte:picture:(\d+)/g

/** A vector's content with each picture's href filled in, as `href` gives it. */
export const withHrefs = (content: string, href: (index: number) => string): string =>
  content.replaceAll(placeholders, (_, index: string) => href(Number(index)))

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

/** How many shapes usvg writes back for an SVG, with no fonts; undefined when it can't read it. */
const shapesIn = (read: Usvg, text: string) =>
  read(text).pipe(
    Result.map(({ svg }) => [...svg.matchAll(/<path\b/g)].length),
    Result.getOrUndefined,
  )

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
 * spans, and the shapes usvg writes back are the text it draws. Its style sheets pick the stand-in
 * as they pick the text, by class, id and place, and the shape is one they don't name, so no rule
 * for that kind of shape hides it. A sheet that could tell the two apart, by naming text, by an
 * attribute, by `:not()` or by `*-of-type`, every shape named, or an SVG usvg can't read: the text
 * is taken to be drawn.
 */
const showsText = (read: Usvg, text: string): boolean => {
  const sheets = [...text.matchAll(styleSheet)].map(([, sheet = ""]) => sheet).join("\n")
  if (/(?<![\w-])(?:text|tspan|textPath)(?![\w-])|\[|:not\(|-of-type/i.test(sheets)) return true
  const standIn = standIns.find(([name]) => !new RegExp(`(?<![\\w-])${name}(?![\\w-])`, "i").test(sheets))
  if (standIn === undefined) return true
  const [shape, drawn] = standIn
  const without = shapesIn(read, text)
  const standing = shapesIn(
    read,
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
export interface Fonts {
  readonly files: ReadonlyArray<string>
  /**
   * The family of the default font's face, as its file names it: what any other family falls back
   * to. None when the film declares no font, and then an SVG has no text to set.
   */
  readonly family: string | undefined
  /** Each font's face family by the composition's key for it: a family an SVG names is either. */
  readonly keys: ReadonlyMap<string, string>
}

// Families CSS names by what they look like, which fall back to the default font as they should.
const generic = /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|emoji|math|fangsong)$/i
/**
 * A font family as CSS reads it: bare when each of its words is a CSS identifier, quoted otherwise.
 * A word such as the `2P` of "Press Start 2P" can't stand bare, and a renderer that reads CSS by the
 * letter, as usvg does, drops the whole family for its fallback.
 */
export const cssFamily = (name: string, quote = "'"): string =>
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
 * An SVG's text with each font family it names by a composition's key renamed to that font's face,
 * and the families it asks for that are neither a key nor a face: the first named in each list
 * that has none, generic families aside. Only its styling is read, in its tags' attributes and its
 * style sheets, so text it shows that looks like CSS stays as it is.
 */
const withFonts = (text: string, fonts: Fonts) => {
  const keys = new Map([...fonts.keys].map(([key, face]) => [key.toLowerCase(), face]))
  const faces = new Set([...fonts.keys.values()].map((face) => face.toLowerCase()))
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
    if (asked.length > 0 && !named.some((name) => faces.has(name.toLowerCase())) && drawsText && styles) {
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

// An href that embeds an SVG as data: the attribute's name, its quote and the SVG in base64.
const embeddedSvg = /((?:[\w.-]+:)?href\s*=\s*)(["'])data:image\/svg\+xml;base64,\s*([^"']*)\2/g

const decodedSvg = (encoded: string) => {
  const bytes = Base64.decode(encoded.replaceAll(/\s/g, ""))
  return Result.isSuccess(bytes) ? svgText(bytes.success) : undefined
}

// The SVGs an SVG embeds as data, decoded.
const embeddedSvgs = (text: string): ReadonlyArray<string> =>
  [...text.replaceAll(/<!--[\s\S]*?-->/g, "").matchAll(embeddedSvg)].flatMap(([, , , encoded = ""]) => {
    const inner = decodedSvg(encoded)
    return inner === undefined ? [] : [inner]
  })

/** An SVG's text with its font families renamed, and the families it asks for that the film lacks. */
interface Named {
  readonly text: string
  readonly missing: ReadonlySet<string>
}

/**
 * `withFonts` for an SVG and the SVGs it embeds as data, at any depth: usvg sets an embedded SVG's
 * text with the SVG around it, so its families are renamed in its data first.
 */
const withFontsDeep = (text: string, fonts: Fonts, depth: number): Named => {
  const named = withFonts(text, fonts)
  if (depth >= deepest) return named
  const missing = new Set(named.missing)
  const written = named.text.replaceAll(embeddedSvg, (whole, attribute: string, quote: string, encoded: string) => {
    const inner = decodedSvg(encoded)
    if (inner === undefined) return whole
    const nested = withFontsDeep(inner, fonts, depth + 1)
    for (const family of nested.missing) missing.add(family)
    return `${attribute}${quote}data:image/svg+xml;base64,${Base64.encode(nested.text)}${quote}`
  })
  return { text: written, missing }
}

/**
 * Whether an SVG draws text, or one it embeds does, at any depth: usvg writes an embedded SVG back
 * as it drew it, so with no font its text is gone before the embedded SVG is read on its own.
 */
const drawsText = (read: Usvg, text: string, depth = 0): boolean =>
  (textIn(text) && showsText(read, text)) ||
  (depth < deepest && embeddedSvgs(text).some((inner) => drawsText(read, inner, depth + 1)))

const attribute = (attributes: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1]

// What draws, in a source and in what usvg wrote of it: fewer written than read means usvg left some out.
// A source's elements may carry a namespace's prefix (`<ns0:path>`), as Python's ElementTree writes them.
const drawn = /<(?:[\w.-]+:)?(?:path|rect|circle|ellipse|line|polyline|polygon|text|image|use)\b/g
const count = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].length

/** What reading an SVG found so far: the pictures it embeds, and how many ids it renumbered. */
interface Found {
  readonly pictures: Array<Picture>
  ids: number
  readonly missingFonts: Set<string>
}

/**
 * Reads an SVG's text into a `Vector`. Its ids become `svg.<name>.<n>`: an asset's name has no dot
 * and the frame's own ids none either, so they can't meet another SVG's or the frame's.
 */
export const read = Effect.fnUntraced(function* (text: string, name: string, fonts: Fonts) {
  const found: Found = { pictures: [], ids: 0, missingFonts: new Set() }
  const vector = yield* readAt(yield* usvg, text, name, fonts, found, 0)
  const read: Vector = { ...vector, pictures: found.pictures, missingFonts: [...found.missingFonts] }
  return read
})

const readAt = Effect.fnUntraced(function* (
  usvg: Usvg,
  source: string,
  name: string,
  fonts: Fonts,
  found: Found,
  depth: number,
): Effect.fn.Return<Omit<Vector, "pictures" | "missingFonts">, Problem> {
  // With no font its text would draw as nothing, its own or an SVG's it embeds.
  if (fonts.family === undefined && drawsText(usvg, source)) {
    return yield* problem("fontless", "it draws text")
  }
  const named = withFontsDeep(source, fonts, depth)
  for (const family of named.missing) found.missingFonts.add(family)
  const text = named.text
  // Its markup, without what is only text in it: comments and CDATA sections hold no element.
  const markup = text.replaceAll(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, "")
  if (/<(?:[\w.-]+:)?foreignObject\b/.test(markup)) {
    return yield* problem(
      "unsupported",
      "it has a <foreignObject>, HTML inside the SVG, which a film doesn't draw: draw that part as SVG, or export it as paths",
    )
  }
  const parsed = usvg(text, fonts.files, fonts.family)
  if (Result.isFailure(parsed)) return yield* problem("unreadable", `it can't be read as SVG (${parsed.failure})`)
  const { svg: plain, width, height } = parsed.success
  // A picture it links to, by URL or by a path, rather than holds as data.
  const linked = [...markup.matchAll(/<(?:[\w.-]+:)?image\b[^>]*?\s(?:[\w.-]+:)?href\s*=\s*["']([^"']*)["']/g)].flatMap(
    ([, href = ""]) => (href.startsWith("data:") ? [] : [href]),
  )
  const external = [...new Set([...linked, ...parsed.success.linked])]
  if (external.length > 0) {
    return yield* problem(
      "linked",
      `it links to ${external.map((href) => `"${href}"`).join(", ")}, which a film doesn't fetch: embed the picture in the SVG as data, or leave it out`,
    )
  }
  // Empty, its root is written closed on itself: `<svg .../>`.
  const root = /<svg\b([^>]*?)(?:\/>|>([\s\S]*)<\/svg>)\s*$/.exec(plain)
  if (root === null) return yield* problem("unreadable", "it was written back without a root <svg>")
  const [, attributes = "", inside = ""] = root
  if (!(width > 0 && height > 0)) {
    return yield* problem("sizeless", "it has no size: give its root a width and a height, or a viewBox")
  }
  // A picture usvg can't decode it leaves out, as it does one hidden or never used: each is read on
  // its own, and one it doesn't write back is one it can't draw.
  const embedded = [
    ...markup.matchAll(/<(?:[\w.-]+:)?image\b[^>]*?\s(?:[\w.-]+:)?href\s*=\s*(?:"(data:[^"]*)"|'(data:[^']*)')/g),
  ].map(([, double, single]) => (double ?? single ?? "").replaceAll('"', "&quot;"))
  for (const href of new Set(embedded)) {
    const alone = usvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><image width="1" height="1" href="${href}"/></svg>`,
    )
    if (Result.isFailure(alone) || !/<image\b/.test(alone.success.svg)) {
      return yield* problem(
        "unreadable",
        "it embeds a picture that can't be decoded: embed it again as a PNG or a JPEG",
      )
    }
  }
  // A source that draws something, of which usvg wrote nothing, had what it doesn't draw.
  if (
    count(inside, drawn) === 0 &&
    count(markup.replaceAll(/<(?:[\w.-]+:)?defs\b[\s\S]*?<\/(?:[\w.-]+:)?defs>/g, ""), drawn) > 0
  ) {
    return yield* problem("dropped", "nothing of it draws: check it draws in a browser, or export it again")
  }

  // Pictures it embeds: an SVG drawn inline, any other kept apart under a placeholder.
  let content = ""
  let last = 0
  for (const image of inside.matchAll(/<image\b([^>]*?)\s*\/>/g)) {
    const [whole, imageAttributes = ""] = image
    content += inside.slice(last, image.index)
    last = image.index + whole.length
    const href = attribute(imageAttributes, "xlink:href") ?? attribute(imageAttributes, "href") ?? ""
    const data = /^data:([\w+/.-]+);base64,\s*([\s\S]*)$/.exec(href)
    if (data === null) {
      return yield* problem("linked", `it embeds a picture it doesn't hold as data: "${href.slice(0, 40)}"`)
    }
    const [, type = "", encoded = ""] = data
    const bytes = Base64.decode(encoded.replaceAll(/\s/g, ""))
    if (Result.isFailure(bytes)) return yield* problem("unreadable", `it embeds a ${type} picture that isn't base64`)
    const rest = imageAttributes.replace(/\s*(?:xlink:)?href="[^"]*"/, "")
    if (type === "image/svg+xml") {
      if (depth >= deepest) return yield* problem("unsupported", `it embeds SVGs in SVGs more than ${deepest} deep`)
      const inner = svgText(bytes.success)
      if (inner === undefined) return yield* problem("unreadable", "it embeds an SVG picture that isn't SVG")
      const nested = yield* readAt(usvg, inner, name, fonts, found, depth + 1)
      const transform = attribute(rest, "transform")
      const placed = rest.replace(/\s*transform="[^"]*"/, "")
      const inline = `<svg${placed} viewBox="0 0 ${nested.width} ${nested.height}">${nested.content}</svg>`
      content += transform === undefined ? inline : `<g transform="${transform}">${inline}</g>`
      continue
    }
    if (type !== "image/png" && type !== "image/jpeg" && type !== "image/gif" && type !== "image/webp") {
      return yield* problem("unsupported", `it embeds a ${type} picture: a PNG, JPEG, GIF, WebP or SVG is drawn`)
    }
    if (Result.isFailure(Result.try(() => imageSize(bytes.success)))) {
      return yield* problem("unreadable", `it embeds a ${type} picture that can't be read`)
    }
    found.pictures.push({ type, bytes: bytes.success })
    content += `<image${rest} xlink:href="${placeholder(found.pictures.length - 1)}"/>`
  }
  content += inside.slice(last)

  // Its ids, and what refers to them, renumbered as its own.
  const ids = new Map<string, string>()
  const renamed = (id: string) => {
    const known = ids.get(id)
    if (known !== undefined) return known
    found.ids++
    const fresh = `svg.${name}.${found.ids}`
    ids.set(id, fresh)
    return fresh
  }
  const owned = content
    .replaceAll(/\bid="([^"]+)"/g, (_, id: string) => `id="${renamed(id)}"`)
    .replaceAll(/url\(#([^)]+)\)/g, (_, id: string) => `url(#${renamed(id)})`)
    .replaceAll(/href="#([^"]+)"/g, (_, id: string) => `href="#${renamed(id)}"`)
  // Its viewBox fits in its size as the file says, as the file draws on its own.
  const viewBox = attribute(attributes, "viewBox") ?? `0 0 ${width} ${height}`
  const aspect = attribute(attributes, "preserveAspectRatio")
  const fitted =
    `<svg width="${width}" height="${height}" viewBox="${viewBox}"` +
    `${aspect === undefined ? "" : ` preserveAspectRatio="${aspect}"`}>${owned}</svg>`
  return { width, height, content: fitted }
})
