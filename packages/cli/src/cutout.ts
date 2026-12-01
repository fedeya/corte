import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Vision from "./vision.ts"

// Lifting the subject out of a picture, on this machine. The layer is Apple's Vision, through
// `native/vision.swift`: it takes Vision's mask of the subjects and cleans its edge, so no
// background shows through it on a new one.

/** The cutout couldn't run here, found no subject, or Vision refused the picture. */
export class CutoutFailed extends Schema.TaggedError<CutoutFailed>()("CutoutFailed", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** A rectangle of the picture in pixels, y going down. */
export const Rect = Schema.Struct({ x: Schema.Int, y: Schema.Int, width: Schema.Int, height: Schema.Int })
export type Rect = typeof Rect.Type

/** What a cutout wrote: the picture's size, its subjects and where they stand, and the part of it the PNG holds. */
export const Lifted = Schema.Struct({
  width: Schema.Int,
  height: Schema.Int,
  subjects: Schema.Int,
  box: Rect,
  output: Rect,
})
export type Lifted = typeof Lifted.Type

/**
 * Lifts the subjects out of pictures onto transparency. Provide `Cutout.layer`, Apple's Vision on
 * macOS, at the edge of the program: it runs nothing until a picture is lifted, so a program that
 * never cuts out runs anywhere with it provided. Any other implementation can stand in for it.
 */
export class Cutout extends Context.Service<
  Cutout,
  {
    /** Writes the subjects of the picture at `input` as a PNG at `output`; `crop` trims it to them. */
    readonly lift: (options: {
      readonly input: string
      readonly output: string
      readonly crop: boolean
    }) => Effect.Effect<Lifted, CutoutFailed>
  }
>()("corte/cli/Cutout") {
  static readonly layer = Layer.effect(
    Cutout,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const vision = yield* Vision.helper
      const failed = (message: string) => (cause: unknown) => new CutoutFailed({ message, cause })
      const lift = Effect.fn("Cutout.lift")(function* (options: {
        readonly input: string
        readonly output: string
        readonly crop: boolean
      }) {
        if (!vision.platform.startsWith("darwin-")) {
          return yield* new CutoutFailed({
            message:
              `corte cuts out with Apple's Vision, on macOS only, not ${vision.platform}. Elsewhere, rembg does it: ` +
              `uvx --from "rembg[cpu,cli]" rembg i -m birefnet-general ${options.input} ${options.output}`,
          })
        }
        yield* fs
          .makeDirectory(path.dirname(path.resolve(options.output)), { recursive: true })
          .pipe(Effect.mapError(failed(`Cannot create the folder for ${options.output}`)))
        const answer = yield* vision
          .run(["cutout", options.input, options.output, ...(options.crop ? ["--crop"] : [])])
          .pipe(Effect.mapError((cause) => new CutoutFailed({ message: cause.message, cause })))
        if (answer.code === 3) {
          return yield* new CutoutFailed({ message: `Vision found no subject to lift in ${options.input}` })
        }
        return yield* decodeLifted(answer.stdout).pipe(
          Effect.mapError(failed("Vision answered something corte can't read")),
        )
      })
      return Cutout.of({ lift })
    }),
  )
}

const decodeLifted = Schema.decodeUnknownEffect(Schema.fromJsonString(Lifted))
