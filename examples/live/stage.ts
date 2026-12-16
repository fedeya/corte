import { Assets, Scene, VideoUI } from "corte-video"
import { Rasterizer } from "corte-video/Rasterizer"
import { Clock, Effect } from "effect"
// Not public: what a film's preparation provides its views so the sources they name (Space's
// renderer, its meshes) are bound to the loaded assets. `VideoUI.mount` has no way to take it.
import * as Sources from "../../packages/core/src/pixels/sources.ts"
import { assets, Broadcast, height, propsAt, type Props, width } from "./Broadcast.ts"
import * as Match from "./match.ts"

export { propsAt }

/** How long each step of a frame took, in milliseconds. */
export interface Timing {
  /** Committing the props and compiling the scene: the JavaScript side. */
  readonly capture: number
  /** Skia and Space drawing it, and reading the pixels back. */
  readonly raster: number
}

/** The monotonic clock, in milliseconds. */
export const millis = Effect.map(Clock.monotonicTimeNanos, (nanos) => Number(nanos) / 1e6)

/**
 * The broadcast mounted once, with its assets loaded and a canvas ready, for the life of the scope.
 * `draw` captures the props and returns the frame's straight RGBA pixels, at `scale` of the
 * broadcast's size: laid out at full size, then drawn smaller, as `corte preview` draws a half-size frame.
 */
export const open = Effect.gen(function* () {
  const loaded = yield* Assets.load(assets, { fps: 30, width })
  const canvas = yield* (yield* Rasterizer).prepare(loaded)
  const bind = Effect.provideService(Sources.Using, loaded[Sources.UseId])
  const live = yield* VideoUI.mount(Broadcast, propsAt([], Match.kickoff), { width, height })
  const draw = Effect.fnUntraced(function* (props: Props, scale: number = 1) {
    const start = yield* millis
    const { scene } = yield* bind(live.capture({ props }))
    const captured = yield* millis
    const sized =
      scale === 1
        ? scene
        : Scene.Frame({
            width: Math.round(width * scale),
            height: Math.round(height * scale),
            root: Scene.Group({
              width,
              height,
              layout: { direction: "overlap", fit: "expand" },
              transform: { scale, origin: "start" },
              children: [scene.root],
            }),
          })
    const rgba = yield* canvas.rgba(sized, { background: "#000000" })
    const end = yield* millis
    const timing: Timing = { capture: captured - start, raster: end - captured }
    return { rgba, timing }
  })
  return {
    draw,
    png: (props: Props) => Effect.flatMap(bind(live.capture({ props })), ({ scene }) => canvas.png(scene)),
  }
})
