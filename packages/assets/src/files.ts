import * as Effect from "effect/Effect"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"

export const sameFile = (a: string | URL, b: string | URL) => typeof a === typeof b && String(a) === String(b)

// A string path can itself look like a URL. Keep the distinction when a shot
// encodes its props as JSON, so the view opens the same file as the timeline.
export const FileSource = Schema.Union([
  Schema.String,
  Schema.Struct({ url: Schema.URLFromString }).pipe(
    Schema.decodeTo(
      Schema.URL,
      SchemaTransformation.transform({ decode: ({ url }) => url, encode: (url) => ({ url }) }),
    ),
  ),
])

export const pathOf = (source: typeof FileSource.Type) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    return typeof source === "string" ? path.resolve(source) : yield* path.fromFileUrl(source)
  })

/**
 * What kind of file an asset is.
 *
 * @category models
 */
export const AssetKind = Schema.Literals(["font", "image", "video", "sound", "source", "filter"])
export type AssetKind = typeof AssetKind.Type

/**
 * A declared font, image, video or sound couldn't be read from its path.
 *
 * @category errors
 */
export class AssetUnreadableError extends Schema.TaggedError<AssetUnreadableError>("corte/Assets/AssetUnreadableError")(
  "AssetUnreadableError",
  { kind: AssetKind, asset: Schema.String, path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    const file = `Cannot read the ${this.kind} "${this.asset}": ${this.path}`
    if (this.kind === "font" && Predicate.isTagged(this.cause, "NativeNotInstalledError")) {
      return `${file}. The Skia native addon is missing. Reinstall corte with its optional dependencies.`
    }
    if (this.kind === "font" && Predicate.isTagged(this.cause, "NativeLoadError")) {
      return `${file}. The Skia native addon could not open or is out of date. Run corte doctor to check the installation.`
    }
    return file
  }
}

/**
 * The key a declared image or video goes by in a scene: letters, digits, `_` and `-`.
 *
 * @category nodes
 */
export const AssetId = Schema.NonEmptyString.check(Schema.isPattern(/^[\w-]+$/)).pipe(Schema.brand("AssetId"))
export type AssetId = typeof AssetId.Type

// Keep the public display path and the kind of input used to open it together.
export const FromUrl = Symbol.for("corte/Assets/FromUrl")
export const location = (source: string | URL) => ({ from: String(source), [FromUrl]: typeof source !== "string" })
export interface Location {
  readonly from?: string | undefined
  readonly [FromUrl]?: boolean
}
export const matches = (held: Location, file: string | URL) =>
  held.from === String(file) && (held[FromUrl] ?? false) === (typeof file !== "string")
