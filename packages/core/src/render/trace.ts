import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type { DecodedVideo, VideoFrame } from "../assets/assets.ts"
import type * as Pixels from "../pixels.ts"
import type * as Sksl from "../pixels/sksl.ts"
import type { Canvas, Rasterizer } from "./rasterizer.ts"

// A renderer that does not report its reads cannot safely reuse earlier frames.
const Reports = "~corte/render/Reports"
type Reporter = Rasterizer["Service"] | Canvas
export const reporting = <A extends Reporter>(renderer: A) => ({ ...renderer, [Reports]: true })
export const reports = (renderer: Reporter) => Reports in renderer && renderer[Reports] === true

// Observe a draw in its own fiber. The renderer keeps the original drawers
// and reports the program it bound or the pixels it actually read.
export interface Observer {
  readonly filter: (
    name: string,
    drawer: Pixels.FilterDrawer,
    params: Schema.Json,
    reach: number,
  ) => Effect.Effect<void, Pixels.SourceError>
  readonly shader: (program: Sksl.Program, params: Schema.Json, inputs: ReadonlyArray<string>) => Effect.Effect<void>
  readonly source: (name: string, params: Schema.Json, canvas: Pixels.Canvas) => Effect.Effect<void>
  readonly video: (asset: string, time: number, frame: VideoFrame) => Effect.Effect<void>
  readonly unverifiable: () => void
}

export const current = Context.Reference<Observer | undefined>("corte/render/Trace", { defaultValue: () => undefined })

export const fill = Effect.fnUntraced(function* (
  name: string,
  source: Pixels.Drawer,
  canvas: Pixels.Canvas,
  params: Schema.Json,
  inputs: Pixels.Inputs,
) {
  yield* source.fill(canvas, params, inputs)
  const trace = yield* current
  if (trace === undefined) return
  if (inputs.size > 0) return trace.unverifiable()
  yield* trace.source(name, params, canvas)
})

export const frameAt = Effect.fnUntraced(function* (asset: string, clip: DecodedVideo, time: number) {
  const frame = yield* clip.frameAt(Duration.seconds(time))
  const trace = yield* current
  if (trace !== undefined) yield* trace.video(asset, time, frame)
  return frame
})
