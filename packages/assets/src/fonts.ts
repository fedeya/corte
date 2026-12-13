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

export const FontNames = Schema.Struct({
  full: Schema.optionalKey(Schema.String),
  postscript: Schema.optionalKey(Schema.String),
})
export type FontNames = typeof FontNames.Type

/** Why font bytes can't be read. */
export const Problem = Schema.Literals(["Malformed", "MissingTables", "NoFamilyName", "NoCharacterMap", "NoCharacters"])
export type Problem = typeof Problem.Type

export const describeProblem = (problem: Problem): string => {
  switch (problem) {
    case "Malformed":
      return "its tables are truncated or malformed"
    case "MissingTables":
      return "it lacks one of the head, hhea, hmtx, cmap or name tables"
    case "NoFamilyName":
      return "it has no family name"
    case "NoCharacterMap":
      return "it has no Unicode character map"
    case "NoCharacters":
      return "it maps none of the characters text is measured with"
  }
}

/**
 * A declared font file isn't a font corte can read: `problem` says what's wrong with it.
 *
 * @category errors
 */
export class NotAFontError extends Schema.TaggedError<NotAFontError>("corte/Assets/NotAFontError")("NotAFontError", {
  asset: Schema.String,
  path: Schema.String,
  problem: Problem,
}) {
  override get message(): string {
    return `"${this.asset}" is not a font corte can read (${describeProblem(this.problem)}): ${this.path}`
  }
}

/**
 * corte couldn't write the font it made from a declared one (a WOFF or WOFF2 unwrapped, a
 * collection's face cut out) into its cache: `$CORTE_CACHE`, else `$XDG_CACHE_HOME/corte`, else
 * `~/.cache/corte`. The font itself is fine.
 *
 * @category errors
 */
export class CacheUnwritableError extends Schema.TaggedError<CacheUnwritableError>("corte/Assets/CacheUnwritableError")(
  "CacheUnwritableError",
  { asset: Schema.String, path: Schema.optionalKey(Schema.String), cause: Schema.Defect() },
) {
  override get message(): string {
    const where = this.path === undefined ? "" : ` (${this.path})`
    return `corte couldn't write the font "${this.asset}" into its cache${where}: set CORTE_CACHE to a folder it can write to`
  }
}

/**
 * A declared font file doesn't hold the face asked for: a collection of faces (TTC, OTC) declared
 * without `face`, which says which of them to use, or a `face` the file holds no face by. `faces`
 * lists the faces it holds, by their full and PostScript names.
 *
 * @category errors
 */
export class FaceNotFoundError extends Schema.TaggedError<FaceNotFoundError>("corte/Assets/FaceNotFoundError")(
  "FaceNotFoundError",
  {
    asset: Schema.String,
    path: Schema.String,
    face: Schema.optionalKey(Schema.String),
    faces: Schema.Array(Schema.Struct({ full: Schema.String, postscript: Schema.optionalKey(Schema.String) })),
  },
) {
  override get message(): string {
    const faces = this.faces
      .map(({ full, postscript }) => (postscript === undefined ? `"${full}"` : `"${full}" (${postscript})`))
      .join(", ")
    const first = this.faces[0]?.full ?? "…"
    return this.face === undefined
      ? `"${this.asset}" is a collection of ${this.faces.length} faces, ${this.path}: say which with Assets.font("${this.asset}", file, { face: "${first}" }), by its full or PostScript name. Its faces: ${faces}`
      : `"${this.asset}" asks for the face "${this.face}", which ${this.path} doesn't hold. Its faces, by full and PostScript name: ${faces}`
  }
}

/** The face renderers select from a font file. The film can declare it under any name. */
export const Face = Schema.Struct({
  family: Schema.String,
  weight: Schema.Int,
  style: Schema.Literals(["normal", "italic"]),
})
export type Face = typeof Face.Type

/**
 * A declared font, loaded: its name, the face renderers know it by, and its file, which for a WOFF,
 * a WOFF2 or a collection is the file of one face made from it in corte's cache.
 *
 * @category models
 */
export interface Font {
  readonly name: string
  readonly face: Face
  readonly path: string
  readonly bytes: Uint8Array
}
