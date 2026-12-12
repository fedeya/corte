import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"

/**
 * An image or a video a film uses that its assets don't declare, or that names another file than
 * the one they declare under its name: declare it, or use the one they declare. A film's timeline
 * meets either asking `Assets.info`. A view that draws another file than the one declared under
 * its name meets the second, with the view in `view`: the frame keeps the name, so it would draw
 * the declared file in its place.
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
      return `The ${this.kind} file "${this.asset}" isn't in the film's assets: declare it in ${list}`
    }
    const fix = "give each file its own name, made once as a value"
    return this.view === undefined
      ? `"${this.asset}" names ${this.declared} in ${list}, not ${this.file}: ${fix}`
      : `The view "${this.view}" draws ${this.file} as "${this.asset}", which names ${this.declared} in ${list}: ${fix}`
  }
}

/**
 * The image or video a file value names, as a film's assets loaded it. A file is its name and its
 * path: one the assets don't hold, or another under a name they do, fails. The one rule the
 * timeline's `Assets.info`, a clip and a view's drawing all look a file up by.
 */
export const declared = <A extends { readonly id: string; readonly from?: string | undefined }>(
  kind: "image" | "video",
  held: ReadonlyMap<string, A>,
  file: { readonly name: string; readonly file: string | URL },
): Effect.Effect<A, UndeclaredAssetError> =>
  Effect.suspend(() => {
    const asked = String(file.file)
    const found = [...held.values()].find(({ id }) => id === file.name)
    if (found === undefined) return Effect.fail(new UndeclaredAssetError({ kind, asset: file.name, file: asked }))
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
