import { Resvg } from "@resvg/resvg-js"
import * as Base64 from "effect/encoding/Base64"
import * as Effect from "effect/Effect"
import * as Result from "effect/Result"

// An SVG file, read as a picture to draw inside the frame's SVG: resvg's parser (usvg) reads it and
// writes it back plain, its CSS applied, its shapes and text turned to paths with the film's fonts,
// its scripts and anything it can't draw left out. Its ids are made its own, an SVG it embeds as a
// picture is drawn inline, and the pictures it embeds as data become images of their own, which
// every backend draws: Skia doesn't draw a picture given as data.

/** An SVG, plain, to draw inside another: its size, its viewBox and what's inside its root. */
export interface Vector {
  readonly width: number
  readonly height: number
  readonly viewBox: string
  readonly content: string
}

/** A picture an SVG embeds as data, lifted out under a name of its own. */
export interface Embedded {
  readonly key: string
  readonly type: "image/png" | "image/jpeg" | "image/gif" | "image/webp"
  readonly bytes: Uint8Array
}

/** Where an embedded picture's href goes in a vector's content, for the writer to fill in. */
export const embeddedHref = (key: string) => `corte:embedded:${key}`
export const embeddedHrefs = /corte:embedded:([\w-]+)/g

/** The fonts an SVG's text is drawn with: the film's own, never the machine's. */
export interface Fonts {
  readonly files: ReadonlyArray<string>
  readonly family: string
}

/** The text of a file that is an SVG, or nothing. */
export const svgText = (bytes: Uint8Array): string | undefined => {
  const text = Result.try(() => new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  return Result.isSuccess(text) && /<svg[\s>]/.test(text.success) ? text.success : undefined
}

const deepest = 4

const attribute = (attributes: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1]

/**
 * Reads an SVG's text into a `Vector`, its ids prefixed with `prefix`, and the pictures it embeds.
 * Fails with what's wrong, in words, for the asset's error to say.
 */
export const read = (text: string, prefix: string, fonts: Fonts) =>
  Effect.gen(function* () {
    const found: Found = { embedded: [], nested: 0 }
    const vector = yield* readAt(text, prefix, fonts, found, 0)
    return { vector, embedded: found.embedded }
  })

/** What reading an SVG found so far: the pictures it embeds, and how many SVGs it drew inline. */
interface Found {
  readonly embedded: Array<Embedded>
  nested: number
}

const readAt = (
  text: string,
  prefix: string,
  fonts: Fonts,
  found: Found,
  depth: number,
): Effect.Effect<Vector, string> =>
  Effect.gen(function* () {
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
      catch: (cause) => `resvg can't read it (${String(cause)})`,
    })
    const external = parsed.imagesToResolve()
    if (external.length > 0) {
      return yield* Effect.fail(
        `it links to ${external.map((href) => `"${href}"`).join(", ")}, which a film doesn't fetch: embed the picture in the SVG as data, or leave it out`,
      )
    }
    const plain = parsed.toString()
    const root = /<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/.exec(plain)
    if (root === null) return yield* Effect.fail("resvg wrote it back without a root <svg>")
    const [, attributes = "", inside = ""] = root
    const { width, height } = parsed
    if (!(width > 0 && height > 0)) {
      return yield* Effect.fail("it has no size: give its root a width and a height or a viewBox")
    }
    const viewBox = attribute(attributes, "viewBox") ?? `0 0 ${width} ${height}`

    // Pictures it embeds: an SVG drawn inline, one of a kind every backend reads lifted out.
    let content = ""
    let last = 0
    for (const image of inside.matchAll(/<image\b([^>]*?)\s*\/>/g)) {
      const [whole, imageAttributes = ""] = image
      content += inside.slice(last, image.index)
      last = image.index + whole.length
      const href = attribute(imageAttributes, "xlink:href") ?? attribute(imageAttributes, "href") ?? ""
      const data = /^data:([\w+/.-]+);base64,\s*([\s\S]*)$/.exec(href)
      if (data === null) {
        return yield* Effect.fail(`it embeds a picture it doesn't hold as data: "${href.slice(0, 40)}"`)
      }
      const [, type = "", encoded = ""] = data
      const bytes = Base64.decode(encoded.replaceAll(/\s/g, ""))
      if (Result.isFailure(bytes)) return yield* Effect.fail(`it embeds a ${type} picture that isn't valid base64`)
      const rest = imageAttributes.replace(/\s*(?:xlink:)?href="[^"]*"/, "")
      if (type === "image/svg+xml") {
        if (depth >= deepest) return yield* Effect.fail(`it embeds SVGs more than ${deepest} deep`)
        const inner = svgText(bytes.success)
        if (inner === undefined) return yield* Effect.fail("it embeds an SVG picture that isn't SVG")
        found.nested++
        const nested = yield* readAt(inner, `${prefix}svg-${found.nested}-`, fonts, found, depth + 1)
        const transform = attribute(rest, "transform")
        const placed = rest.replace(/\s*transform="[^"]*"/, "")
        const drawn = `<svg${placed} viewBox="${nested.viewBox}">${nested.content}</svg>`
        content += transform === undefined ? drawn : `<g transform="${transform}">${drawn}</g>`
        continue
      }
      if (type !== "image/png" && type !== "image/jpeg" && type !== "image/gif" && type !== "image/webp") {
        return yield* Effect.fail(`it embeds a ${type} picture: a PNG, JPEG, GIF, WebP or SVG is drawn`)
      }
      const key = `${prefix}image-${found.embedded.length}`
      found.embedded.push({ key, type, bytes: bytes.success })
      content += `<image${rest} xlink:href="${embeddedHref(key)}"/>`
    }
    content += inside.slice(last)

    // Its ids, and what refers to them, made its own, so they can't meet another SVG's or the frame's.
    const owned = content
      .replaceAll(/\bid="([^"]+)"/g, (_, id: string) => `id="${prefix}${id}"`)
      .replaceAll(/url\(#([^)]+)\)/g, (_, id: string) => `url(#${prefix}${id})`)
      .replaceAll(/href="#([^"]+)"/g, (_, id: string) => `href="#${prefix}${id}"`)
    return { width, height, viewBox, content: owned }
  })
