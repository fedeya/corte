import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import * as Vision from "./vision.ts"

// Finding the faces in a picture, on this machine: to tell before a picture leaves it whether it
// shows a person, and to animate a face from its landmarks.

/** The faces couldn't be looked for here, or Vision refused the picture. */
export class FacesFailed extends Schema.TaggedError<FacesFailed>()("FacesFailed", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

const Box = Schema.Struct({ x: Schema.Finite, y: Schema.Finite, width: Schema.Finite, height: Schema.Finite })
const Point = Schema.Tuple([Schema.Finite, Schema.Finite])

/** A face: its box and turn, and the points of each feature, in pixels with y down. */
export const Face = Schema.Struct({
  box: Box,
  confidence: Schema.Finite,
  roll: Schema.Finite,
  yaw: Schema.Finite,
  pitch: Schema.Finite,
  landmarks: Schema.Record(Schema.String, Schema.Array(Point)),
})
export type Face = typeof Face.Type

/** A picture's size and the faces in it. */
export const Found = Schema.Struct({ width: Schema.Int, height: Schema.Int, faces: Schema.Array(Face) })
export type Found = typeof Found.Type

const decodeFound = Schema.decodeUnknownEffect(Schema.fromJsonString(Found))

/**
 * Finds faces in pictures. `Faces.layer` is Apple's Vision on macOS; like `Cutout.layer`, it runs
 * nothing until it is asked, and fails with FacesFailed elsewhere.
 */
export class Faces extends Context.Service<
  Faces,
  { readonly find: (picture: string) => Effect.Effect<Found, FacesFailed> }
>()("corte/cli/Faces") {
  static readonly layer = Layer.effect(
    Faces,
    Effect.gen(function* () {
      const vision = yield* Vision.helper
      const find = Effect.fn("Faces.find")(
        function* (picture: string) {
          const answer = yield* vision.run(["faces", picture])
          return yield* decodeFound(answer.stdout).pipe(
            Effect.mapError(
              (cause) => new Vision.VisionFailed({ message: "Vision answered something corte can't read", cause }),
            ),
          )
        },
        Effect.mapError((cause) => new FacesFailed({ message: cause.message, cause })),
      )
      return Faces.of({ find })
    }),
  )
}
