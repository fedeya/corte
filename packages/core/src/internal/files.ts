import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Assets from "../render/assets.ts"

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
  { readonly image: object; readonly video: object; readonly files: Map<string, Picture> } | undefined
>("corte/Assets/Requested", { defaultValue: () => undefined })

/**
 * The image or video a file value names, as a film's assets loaded it. A file is its name and its
 * path: one the assets don't hold, or another under a name they do, fails. The one rule the
 * timeline's `Assets.info`, a clip and a view's drawing all look a file up by.
 */
export const declared = <A extends { readonly id: string; readonly from?: string | undefined }>(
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
        if (!requests.files.has(file.name)) requests.files.set(file.name, file)
        return Effect.never
      })
    }
    if (found.from !== asked) {
      return Effect.fail(
        new UndeclaredAssetError({
          kind,
          asset: file.name,
          file: asked,
          declared: found.from ?? "a picture made in memory",
        }),
      )
    }
    return Effect.succeed(found)
  })

/** The error with the view that drew the file, for one met drawing a frame. */
export const drawnBy = ({ kind, asset, file, declared }: UndeclaredAssetError, view: string) =>
  new UndeclaredAssetError({ kind, asset, file, view, ...(declared === undefined ? {} : { declared }) })
