import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Easing, Film, type Scene, Transition, Video } from "corte-video"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { services, skiaOver } from "../../../tests/support.ts"

const video = { width: 40, height: 20, fps: 10 } as const

const Scarlet = Video.view({
  name: "Scarlet",
  view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#FF0000" }),
})
const Navy = Video.view({
  name: "Navy",
  view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#0000FF" }),
})
const prepare = <E, R>(film: Film.Film<Film.NoProps, E, R>) => Film.prepare(film, undefined)

describe("Transition catalog", () => {
  it.effect("opens an iris from a custom point in pixels or percentages and covers the farthest corner", () =>
    Effect.gen(function* () {
      const lookAt = Effect.fnUntraced(function* (at: typeof Scene.Position.Encoded, frame: number) {
        const prepared = yield* prepare(
          Film.make({
            video,
            defaultFont,
            timeline: () =>
              Effect.gen(function* () {
                yield* Film.shot(Scarlet, Effect.sleep("1 second"))
                yield* Film.shot(Navy, Effect.sleep("1 second"), { transition: Transition.iris("0.4 seconds", { at }) })
              }),
          }),
        )
        return yield* (yield* skiaOver(prepared.assets)).look(yield* prepared.sceneAt(Film.FrameIndex.make(frame)))
      })

      // Early in an iris opening from near the top-left corner (4, 4): the corner is already Navy,
      // while the centre and far corner are still Scarlet.
      const early = yield* lookAt({ x: 4, y: 4 }, 9)
      expect(early.at(4, 4)).toEqual([0, 0, 255])
      expect(early.at(20, 10)).toEqual([255, 0, 0])
      expect(early.at(38, 18)).toEqual([255, 0, 0])

      // On the last frame of the transition (progress = easeInOut(0.8) = 0.968), the iris reaches
      // (36, 17) (34.5 px from (4, 4)), where a centre-based radius (22.4 px) would still be Scarlet.
      const end = yield* lookAt({ x: "10%", y: "20%" }, 11)
      expect(end.at(36, 17)).toEqual([0, 0, 255])
    }).pipe(Effect.provide(services)),
  )

  it.effect("wipes and slides from any edge, slices at any angle, zooms from a custom scale, and pipes easing", () =>
    Effect.gen(function* () {
      const middle = Effect.fnUntraced(function* (transition: Transition.Transition) {
        const prepared = yield* prepare(
          Film.make({
            video,
            defaultFont,
            timeline: () =>
              Effect.gen(function* () {
                yield* Film.shot(Scarlet, Effect.sleep("1 second"))
                yield* Film.shot(Navy, Effect.sleep("1 second"), { transition })
              }),
          }),
        )
        return yield* (yield* skiaOver(prepared.assets)).look(yield* prepared.sceneAt(Film.FrameIndex.make(10)))
      })

      // Wipe from right: right side is Navy, left side is still Scarlet.
      const wipeRight = yield* middle(Transition.wipe("0.4 seconds", { from: "right" }))
      expect(wipeRight.at(37, 10)).toEqual([0, 0, 255])
      expect(wipeRight.at(2, 10)).toEqual([255, 0, 0])

      // Wipe from bottom: bottom is Navy, top is Scarlet.
      const wipeBottom = yield* middle(Transition.wipe("0.4 seconds", { from: "bottom" }))
      expect(wipeBottom.at(20, 18)).toEqual([0, 0, 255])
      expect(wipeBottom.at(20, 2)).toEqual([255, 0, 0])

      // Slide from left: incoming enters from the left pushing outgoing to the right.
      const slideLeft = yield* middle(Transition.slide("0.4 seconds", { from: "left" }))
      expect(slideLeft.at(2, 10)).toEqual([0, 0, 255])
      expect(slideLeft.at(37, 10)).toEqual([255, 0, 0])

      // Slide from bottom: incoming rises from the bottom pushing outgoing upward.
      const slideBottom = yield* middle(Transition.slide("0.4 seconds", { from: "bottom" }))
      expect(slideBottom.at(20, 18)).toEqual([0, 0, 255])
      expect(slideBottom.at(20, 2)).toEqual([255, 0, 0])

      // Horizontal slice (angle 0): top and bottom halves part vertically, revealing Navy in the middle band.
      const sliceHoriz = yield* middle(Transition.slice("0.4 seconds", { angle: 0 }))
      expect(sliceHoriz.at(20, 10)).toEqual([0, 0, 255])
      expect(sliceHoriz.at(20, 0)).toEqual([255, 0, 0])
      expect(sliceHoriz.at(20, 19)).toEqual([255, 0, 0])

      // Slide with overshooting `backOut` clamps progress to [0, 1] so no empty canvas gap opens on the trailing edge.
      const backOutSlide = yield* middle(Transition.slide("0.6 seconds").pipe(Transition.easing(Easing.backOut)))
      expect(backOutSlide.at(39, 10)).toEqual([0, 0, 255])

      // Zoom from custom scale with overshooting easing (`backOut`) stays valid and blends cleanly.
      const zoom = yield* middle(Transition.zoom("0.4 seconds", { scale: 0.6 }).pipe(Transition.easing(Easing.backOut)))
      const [, , blue = 0] = zoom.at(20, 10)
      expect(blue).toBeGreaterThan(100)

      // Slice with overshooting `backIn` (negative progress on early frame 8) clamps parting to >= 0
      // so the halves never slide inward over each other.
      const backInSlice = yield* prepare(
        Film.make({
          video,
          defaultFont,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Scarlet, Effect.sleep("1 second"))
              yield* Film.shot(Navy, Effect.sleep("1 second"), {
                transition: Transition.easing(Transition.slice("0.4 seconds", { angle: 0 }), Easing.backIn),
              })
            }),
        }),
      )
      const earlySlice = yield* (yield* skiaOver(backInSlice.assets)).look(
        yield* backInSlice.sceneAt(Film.FrameIndex.make(8)),
      )
      expect(earlySlice.at(20, 10)).toEqual([255, 0, 0])
      expect(earlySlice.at(20, 0)).toEqual([255, 0, 0])
      expect(earlySlice.at(20, 19)).toEqual([255, 0, 0])
    }).pipe(Effect.provide(services)),
  )
})
