import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Files from "./files.ts"

const FontFileTypeId = "~corte/Assets/FontFile"

/** A face of a Google Fonts family. */
const GoogleFace = Schema.Struct({
  family: Schema.String,
  weight: Schema.Finite,
  style: Schema.Literals(["normal", "italic"]),
})

/**
 * A font face a film sets text in, made once as a value: `Assets.font("Brand", url)` for a
 * file, `GoogleFonts.Inter({ weight: 700 })` for a Google face. Set text
 * with `.style({ font: Brand })`. The schema checks the shape of a font reference.
 * Use the generated `GoogleFonts` functions for type-checked family weights and styles.
 *
 * @category models
 */
export const FontFile = Schema.Struct({
  [FontFileTypeId]: Schema.Literal(FontFileTypeId),
  name: Schema.String,
  origin: Schema.Union([
    Schema.TaggedStruct("File", { file: Files.FileSource, face: Schema.optionalKey(Schema.String) }),
    Schema.TaggedStruct("Google", GoogleFace.fields),
  ]),
})
export type FontFile = typeof FontFile.Type
export type FontOrigin = FontFile["origin"]

/**
 * Whether a value is an `Assets.FontFile`.
 *
 * @category guards
 */
export const isFontFile = (u: unknown): u is FontFile => Predicate.hasProperty(u, FontFileTypeId)

export const make = (name: string, origin: FontOrigin): FontFile => ({ [FontFileTypeId]: FontFileTypeId, name, origin })

/**
 * A font file, TTF, OTF, WOFF or WOFF2, for a film to set text in: one face, under a name.
 * Pass it directly to `.style({ font: Brand })` or `Text.layout`. If an SVG names the face in
 * `font-family`, pass it to `Assets.image` in `{ fonts: [Brand] }` under that name. For example, a face named
 * `Arial` sets the SVG’s `font-family="Arial"` text, whatever the file holds.
 * Google Fonts' faces come from `GoogleFonts`. A web page's own font, WOFF or WOFF2, is unwrapped
 * into corte's cache when the assets load.
 *
 * A collection of faces (TTC, OTC), as Noto's CJK fonts are, needs `face`: which of them, by its
 * full or PostScript name ("Noto Sans CJK JP Bold", "NotoSansCJKjp-Bold"), as CSS's `local()`
 * names one. Without it, or with a name the file holds no face by, loading fails with
 * `FaceNotFoundError`, which lists the faces. On a file of one face, `face` checks it's the one.
 *
 * ```ts
 * import { Assets, Video } from "corte-video"
 *
 * export const Brand = Assets.font("Brand", new URL("./Brand-Bold.otf", import.meta.url))
 * export const Kanji = Assets.font("Kanji", new URL("./NotoSansCJK.ttc", import.meta.url), {
 *   face: "Noto Sans CJK JP Bold",
 * })
 *
 * export const Title = Video.view({
 *   name: "Title",
 *   view: (h) => h.label.style({ font: Brand, fontSize: 72 }).children("corte"),
 * })
 * ```
 *
 * @category constructors
 */
export const font = (name: string, file: string | URL, options?: FontOptions): FontFile =>
  make(name, { _tag: "File", file, ...(options?.face === undefined ? {} : { face: options.face }) })

/**
 * How `Assets.font` reads its file.
 *
 * @category models
 */
export interface FontOptions {
  /**
   * Which face of the file, by its full or PostScript name ("Helvetica Bold", "Helvetica-Bold"):
   * needed for a collection of faces (TTC, OTC); on a file of one face, checked against it.
   */
  readonly face?: string | undefined
}

export const sameOrigin = (a: FontOrigin, b: FontOrigin) =>
  a._tag === "File" && b._tag === "File"
    ? Files.sameFile(a.file, b.file) && a.face?.toLowerCase() === b.face?.toLowerCase()
    : a._tag === "Google" && b._tag === "Google"
      ? a.family === b.family && a.weight === b.weight && a.style === b.style
      : false

/**
 * A Google face couldn't be downloaded: offline, or Google doesn't serve it. A face downloads once,
 * into corte's cache (`$CORTE_CACHE`, else `~/.cache/corte`), and loads offline from then on.
 *
 * @category errors
 */
export class FontDownloadError extends Schema.TaggedError<FontDownloadError>("corte/Assets/FontDownloadError")(
  "FontDownloadError",
  {
    asset: Schema.String,
    family: Schema.String,
    weight: Schema.Finite,
    style: Schema.Literals(["normal", "italic"]),
    url: Schema.String,
    /** The HTTP status Google answered with, when it answered: it doesn't serve the face. */
    status: Schema.optionalKey(Schema.Finite),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    const face = `${this.family} ${this.weight}${this.style === "italic" ? " italic" : ""}`
    return this.status === undefined
      ? `Cannot download the Google font "${this.asset}" (${face}) from ${this.url}: connect once to keep it in corte's cache, or declare a file with Assets.font`
      : `Google doesn't serve the font "${this.asset}" (${face}): ${this.url} answered ${this.status}. Pick a weight and style its family has, or declare a file with Assets.font`
  }
}
