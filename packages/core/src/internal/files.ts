import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import type * as Assets from "../render/assets.ts"

export const FilmDefaults = Symbol.for("corte/Assets/FilmDefaults")
export const ImageFileTypeId = "~corte/Assets/ImageFile"
export const SvgFonts = Symbol.for("corte/Assets/SvgFonts")

export const sameFile = (a: string | URL, b: string | URL) => typeof a === typeof b && String(a) === String(b)

// Keep the public display path and the kind of input used to open it together.
export const FromUrl = Symbol.for("corte/Assets/FromUrl")
export const location = (source: string | URL) => ({ from: String(source), [FromUrl]: typeof source !== "string" })
interface Location {
  readonly from?: string | undefined
  readonly [FromUrl]?: boolean
}
export const matches = (held: Location, file: string | URL) =>
  held.from === String(file) && (held[FromUrl] ?? false) === (typeof file !== "string")

export const sameOrigin = (a: Assets.FontFile["origin"], b: Assets.FontFile["origin"]) =>
  a._tag === "File" && b._tag === "File"
    ? sameFile(a.file, b.file) && a.face?.toLowerCase() === b.face?.toLowerCase()
    : a._tag === "Google" && b._tag === "Google"
      ? a.family === b.family && a.weight === b.weight && a.style === b.style
      : false

interface ImageFonts {
  readonly [SvgFonts]?: ReadonlyArray<Assets.FontFile>
}

export const sameImageFonts = (image: ImageFonts & { readonly id: string }, file: Assets.ImageFile) => {
  const held = image[SvgFonts]
  if (held === undefined) return true
  const requested = file.fonts ?? []
  return (
    held.length === requested.length &&
    held.every((face, i) => {
      const other = requested[i]
      return other !== undefined && face.name === other.name && sameOrigin(face.origin, other.origin)
    })
  )
}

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

/**
 * Two files under the same name in one preparation, or a file missing from the options of
 * a standalone `Assets.load`. A view that encounters another file under its name reports the
 * view and both files. Make each file once and give it its own name.
 *
 * @category errors
 */
export class UndeclaredAssetError extends Schema.TaggedError<UndeclaredAssetError>("corte/Assets/UndeclaredAssetError")(
  "UndeclaredAssetError",
  {
    kind: Schema.Literals(["image", "video"]),
    asset: Schema.String,
    /** The file asked for: its path or URL. */
    file: Schema.String,
    /** The file the assets declare under its name, when they declare another. */
    declared: Schema.optionalKey(Schema.String),
    /** The view that draws the file, when a view asked for it. */
    view: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    const list = `assets.${this.kind}s`
    if (this.declared === undefined) {
      return `The ${this.kind} file "${this.asset}" is missing: include it in ${list} when calling Assets.load`
    }
    if (this.kind === "image" && this.file === this.declared) {
      const where = this.view === undefined ? "" : ` in view "${this.view}"`
      return `Image "${this.asset}"${where} uses different SVG fonts for ${this.file}. Give each version its own image name`
    }
    const fix = "give each file its own name, made once as a value"
    return this.view === undefined
      ? `"${this.asset}" names ${this.declared} in this preparation, not ${this.file}: ${fix}`
      : `The view "${this.view}" draws ${this.file} as "${this.asset}", which names ${this.declared} in this preparation: ${fix}`
  }
}

// A timeline can't wait for I/O. A missing file suspends this branch of the
// timeline until the film has read it between runs, like a voice's take.
export type Picture = Assets.ImageFile | Assets.VideoFile
export const Requested = Context.Reference<
  | {
      readonly image: object
      readonly video: object
      readonly sound: object
      readonly used: Set<object>
      readonly files: Map<string, Picture | Assets.SoundFile>
    }
  | undefined
>("corte/Assets/Requested", { defaultValue: () => undefined })

/**
 * The image or video a file value names, as a film's assets loaded it. A file is its name and its
 * path: one the assets don't hold, or another under a name they do, fails. The one rule the
 * timeline's `Assets.info`, a clip and a view's drawing all look a file up by.
 */
export const declared = <A extends ImageFonts & Location & { readonly id: string }>(
  kind: "image" | "video",
  held: ReadonlyMap<string, A>,
  file: Picture,
): Effect.Effect<A, UndeclaredAssetError> =>
  Effect.suspend(() => {
    const asked = String(file.file)
    const found = held.get(file.name)
    if (found === undefined) {
      return Effect.flatMap(Requested, (requests) => {
        if (requests === undefined || held !== requests[kind]) {
          return Effect.fail(new UndeclaredAssetError({ kind, asset: file.name, file: asked }))
        }
        const key = "picture/" + file.name
        if (!requests.files.has(key)) requests.files.set(key, file)
        return Effect.interruptible(Effect.never)
      })
    }
    if (!matches(found, file.file) || (ImageFileTypeId in file && !sameImageFonts(found, file))) {
      return Effect.fail(
        new UndeclaredAssetError({
          kind,
          asset: file.name,
          file: asked,
          declared:
            found.from === asked && !matches(found, file.file)
              ? `${found[FromUrl] ? "URL" : "literal path"} ${asked}`
              : (found.from ?? "a picture made in memory"),
        }),
      )
    }
    return Effect.map(Requested, (requests) => {
      if (requests !== undefined && held === requests[kind]) requests.used.add(found)
      return found
    })
  })

/** The error with the view that drew the file, for one met drawing a frame. */
export const drawnBy = ({ kind, asset, file, declared }: UndeclaredAssetError, view: string) =>
  new UndeclaredAssetError({ kind, asset, file, view, ...(declared === undefined ? {} : { declared }) })
