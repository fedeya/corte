import { Resvg } from "@resvg/resvg-js"
import { gunzipSync } from "node:zlib"
import * as Base64 from "effect/encoding/Base64"
import * as Effect from "effect/Effect"
import * as Result from "effect/Result"
import { imageSize } from "image-size"

// An SVG file, read as a picture to draw inside the frame's SVG: resvg's parser (usvg) reads it and
// writes it back plain, its CSS applied, its shapes and text turned to paths with the film's fonts.
// Its ids are renumbered as its own, an SVG it embeds as a picture is drawn inline, and the pictures
// it embeds as data are kept apart, for each backend to give its own href: Skia doesn't draw a
// picture given as data. What usvg would leave out without a word, it refuses instead.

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

/** The fonts an SVG's text is drawn with: the film's own, never the machine's. */
export interface Fonts {
  readonly files: ReadonlyArray<string>
  /** The family of the default font's face, as its file names it: what any other family falls back to. */
  readonly family: string
  /** Each font's face family by the composition's key for it: a family an SVG names is either. */
  readonly keys: ReadonlyMap<string, string>
}

// Families CSS names by what they look like, which fall back to the default font as they should.
const generic = /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|emoji|math|fangsong)$/i

// A CSS family list: names bare or quoted, in a `style` attribute (`&quot;`) or a `<style>`. A double
// quote that closes the attribute isn't one: what follows it has an `=` or a `>`.
const cssList = String.raw`((?:&quot;[^&;]*&quot;|'[^']*'|"[^"<>=]*"|[^;"'}<])+)`
// A `font-family` attribute, in either quotes, a CSS `font-family` declaration, or the `font`
// shorthand, whose family list follows its size and line height.
const familyLists = new RegExp(
  [
    String.raw`(font-family\s*=\s*")([^"]*)(")`,
    String.raw`(font-family\s*=\s*')([^']*)(')`,
    String.raw`(font-family\s*:\s*)${cssList}()`,
    String.raw`((?<![\w-])font\s*:\s*(?:[^;"'}<]*?\s)?[\d.]+[a-z%]*(?:\s*\/\s*[\d.]+[a-z%]*)?\s+)${cssList}()`,
  ].join("|"),
  "g",
)

/**
 * An SVG's text with each font family it names by a composition's key renamed to that font's face,
 * and the families it asks for that are neither a key nor a face: the first named in each list
 * that has none, generic families aside.
 */
const withFonts = (text: string, fonts: Fonts) => {
  const keys = new Map([...fonts.keys].map(([key, face]) => [key.toLowerCase(), face]))
  const faces = new Set([...fonts.keys.values()].map((face) => face.toLowerCase()))
  const missing = new Set<string>()
  const written = text.replaceAll(familyLists, (whole: string, ...groups: Array<string | undefined>) => {
    const [before, list, after] =
      groups[0] !== undefined
        ? [groups[0], groups[1] ?? "", groups[2] ?? ""]
        : groups[3] !== undefined
          ? [groups[3], groups[4] ?? "", groups[5] ?? ""]
          : groups[6] !== undefined
            ? [groups[6], groups[7] ?? "", ""]
            : [groups[9] ?? "", groups[10] ?? "", ""]
    const names = list.split(",").map((name) => name.trim().replaceAll(/^["']|["']$|&quot;/g, ""))
    const named = names.map((name) => keys.get(name.toLowerCase()) ?? name)
    const asked = names.filter((name) => name !== "" && !generic.test(name))
    if (asked.length > 0 && !named.some((name) => faces.has(name.toLowerCase())) && /<text\b/.test(text)) {
      missing.add(asked[0] ?? "")
    }
    // Plain names need no quotes, which the attribute's own would clash with.
    const listed = named.map((name) => (/^[\p{L}_][\p{L}\p{N}_ -]*$/u.test(name) ? name : `'${name}'`))
    return before === "" ? whole : `${before}${listed.join(", ")}${after}`
  })
  return { text: written, missing }
}

/** Why an SVG can't be drawn: what kind of problem, and what it is, in words that say what to change. */
export interface Problem {
  readonly kind: "unreadable" | "linked" | "unsupported" | "dropped" | "sizeless"
  readonly detail: string
}

const problem = (kind: Problem["kind"], detail: string) => Effect.fail<Problem>({ kind, detail })

/** The text of a file that is an SVG, gzipped (`.svgz`) or not, or nothing. */
export const svgText = (bytes: Uint8Array): string | undefined => {
  const plain = bytes[0] === 0x1f && bytes[1] === 0x8b ? Result.try(() => gunzipSync(bytes)) : Result.succeed(bytes)
  if (Result.isFailure(plain)) return undefined
  const text = Result.try(() => new TextDecoder("utf-8", { fatal: true }).decode(plain.success))
  return Result.isSuccess(text) && /<svg[\s>]/.test(text.success) ? text.success : undefined
}

const deepest = 4

const attribute = (attributes: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1]

// What draws, in a source and in what usvg wrote of it: fewer written than read means usvg left some out.
const drawn = /<(?:path|rect|circle|ellipse|line|polyline|polygon|text|image|use)\b/g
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
  const vector = yield* readAt(text, name, fonts, found, 0)
  const read: Vector = { ...vector, pictures: found.pictures, missingFonts: [...found.missingFonts] }
  return read
})

const readAt = Effect.fnUntraced(function* (
  source: string,
  name: string,
  fonts: Fonts,
  found: Found,
  depth: number,
): Effect.fn.Return<Omit<Vector, "pictures" | "missingFonts">, Problem> {
  const named = withFonts(source, fonts)
  for (const family of named.missing) found.missingFonts.add(family)
  const text = named.text
  if (/<foreignObject\b/.test(text)) {
    return yield* problem(
      "unsupported",
      "it has a <foreignObject>, HTML inside the SVG, which a film doesn't draw: draw that part as SVG, or export it as paths",
    )
  }
  const parsed = yield* Effect.try({
    try: () =>
      new Resvg(text, {
        font: {
          loadSystemFonts: false,
          fontFiles: [...fonts.files],
          defaultFontFamily: fonts.family,
          serifFamily: fonts.family,
          sansSerifFamily: fonts.family,
          monospaceFamily: fonts.family,
          cursiveFamily: fonts.family,
          fantasyFamily: fonts.family,
        },
      }),
    catch: (cause): Problem => ({ kind: "unreadable", detail: `resvg can't read it (${String(cause)})` }),
  })
  // A picture it links to, by URL or by a path, rather than holds as data.
  const linked = [...text.matchAll(/<image\b[^>]*?\s(?:xlink:)?href\s*=\s*["']([^"']*)["']/g)].flatMap(
    ([, href = ""]) => (href.startsWith("data:") ? [] : [href]),
  )
  const external = [...new Set([...linked, ...parsed.imagesToResolve()])]
  if (external.length > 0) {
    return yield* problem(
      "linked",
      `it links to ${external.map((href) => `"${href}"`).join(", ")}, which a film doesn't fetch: embed the picture in the SVG as data, or leave it out`,
    )
  }
  const plain = parsed.toString()
  const root = /<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/.exec(plain)
  if (root === null) return yield* problem("unreadable", "resvg wrote it back without a root <svg>")
  const [, attributes = "", inside = ""] = root
  const { width, height } = parsed
  if (!(width > 0 && height > 0)) {
    return yield* problem("sizeless", "it has no size: give its root a width and a height, or a viewBox")
  }
  // A picture usvg can't decode it leaves out, as it does one hidden or never used: each is read on
  // its own, and one it doesn't write back is one it can't draw.
  const embedded = [...text.matchAll(/<image\b[^>]*?\s(?:xlink:)?href\s*=\s*(?:"(data:[^"]*)"|'(data:[^']*)')/g)].map(
    ([, double, single]) => (double ?? single ?? "").replaceAll('"', "&quot;"),
  )
  for (const href of new Set(embedded)) {
    const alone = Result.try(() =>
      new Resvg(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><image width="1" height="1" href="${href}"/></svg>`,
        { font: { loadSystemFonts: false } },
      ).toString(),
    )
    if (Result.isFailure(alone) || !/<image\b/.test(alone.success)) {
      return yield* problem("unreadable", "it embeds a picture resvg can't decode: embed it again as a PNG or a JPEG")
    }
  }
  // A source that draws something, of which usvg wrote nothing, had what it doesn't draw.
  if (count(inside, drawn) === 0 && count(text.replaceAll(/<defs\b[\s\S]*?<\/defs>/g, ""), drawn) > 0) {
    return yield* problem("dropped", "resvg draws nothing of it: check it draws in a browser, or export it again")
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
      const nested = yield* readAt(inner, name, fonts, found, depth + 1)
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
  // Its viewBox fits in its size as the file says, as resvg draws the file itself.
  const viewBox = attribute(attributes, "viewBox") ?? `0 0 ${width} ${height}`
  const aspect = attribute(attributes, "preserveAspectRatio")
  const fitted =
    `<svg width="${width}" height="${height}" viewBox="${viewBox}"` +
    `${aspect === undefined ? "" : ` preserveAspectRatio="${aspect}"`}>${owned}</svg>`
  return { width, height, content: fitted }
})
