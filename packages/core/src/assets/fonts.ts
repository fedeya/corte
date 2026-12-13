import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import type * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as HttpClient from "effect/http/HttpClient"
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
  [FontFileTypeId]: Schema.tag(FontFileTypeId),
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

// The published package supplies the provider. A local face needs only the file system.
export type Provider = Effect.Effect<{
  readonly defaultFace: FontFile
  readonly resolve: (
    name: string,
    face: Exclude<FontOrigin, { readonly _tag: "File" }>,
  ) => Effect.Effect<string, FontDownloadError, FileSystem.FileSystem | Path.Path | HttpClient.HttpClient>
}>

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

// Prepared drawers share the film's live font table. A later frame may add another face.
export const Faces = Context.Reference<ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>>(
  "corte/Assets/Faces",
  { defaultValue: () => [] },
)
