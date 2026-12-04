import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Assets, Composition, Film, Pixels, Video } from "corte"
import { assets } from "../examples/hello-video/settings.ts"
import * as Check from "../packages/cli/src/check.ts"
import { resvgOver } from "./support.ts"

// `corte check` builds every frame's Scene IR, draws nothing, and names everything a render would
// stop at: what a frame draws that the composition doesn't declare, and the frames that don't build.

const Wave = Assets.image("Wave", new URL("../examples/showcase/assets/wave.png", import.meta.url))
const Stripes = Pixels.source("Stripes", { params: Schema.Struct({}), draw: ({ rgba }) => rgba.fill(255) })

const Busy = Video.view({
  name: "Busy",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    if (frame === 7) throw new Error("The pen ran dry")
    return h.group(
      h.label.geometry({ x: 0, y: 10 }).style({ family: "Mono" }).children("code"),
      frame < 5 ? h.image.source(Wave).geometry({ x: 0, y: 0, width: 10, height: 10 }) : null,
      h.pixels.source(Stripes.with({})).geometry({ x: 0, y: 0, width: 10, height: 10 }),
    )
  },
})

const prepare = (declared: Assets.Options) =>
  Composition.prepare(
    Film.composition({
      video: { width: 80, height: 40, fps: 10 },
      assets: declared,
      timeline: () => Film.shot(Busy, Effect.sleep("1 second")),
    }),
  )

describe("corte check", () => {
  it.effect("names each undeclared font, image and source once, with its frames, and each frame that fails", () =>
    Effect.gen(function* () {
      const report = yield* Check.check(yield* prepare(assets))
      expect(report.frames).toBe(10)
      expect(
        report.undeclared.map(({ kind, key, firstFrame, lastFrame, frames }) => [
          kind,
          key,
          firstFrame,
          lastFrame,
          frames,
        ]),
      ).toEqual([
        ["font", "Mono", 0, 9, 9],
        ["image", "Wave", 0, 4, 5],
        ["source", "Stripes", 0, 9, 9],
      ])
      expect(report.undeclared[1]?.message).toBe(
        'Image "Wave" isn\'t declared: add the value Assets.image("Wave", …) makes to assets.images',
      )
      expect(report.broken).toHaveLength(1)
      expect(report.broken[0]).toMatchObject({ firstFrame: 7, frames: 1 })
      expect(report.broken[0]?.message).toContain("The pen ran dry")
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("names a node resvg couldn't reach, once, with its frames", () =>
    Effect.gen(function* () {
      // From frame 3, a shadow brings in a disc from more than twice the frame's width away.
      const Far = Video.view({
        name: "Far",
        reads: { time: Video.Time },
        view: (h) =>
          h.group
            .shadow({ x: h.reads.time.frame < 3 ? -20 : -200, y: 0, blur: 0, color: "#FFFFFF" })
            .children(
              h.rect.geometry({ x: 0, y: 30, width: 80, height: 10 }).style({ fill: "#224466" }),
              h.ellipse.geometry({ cx: 230, cy: 20, rx: 4, ry: 4 }).style({ fill: "#FFFFFF", opacity: 0.5 }),
            ),
      })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video: { width: 80, height: 40, fps: 10 },
          assets,
          timeline: () => Film.shot(Far, Effect.sleep("1 second")),
        }),
      )
      const { broken } = yield* Check.check(prepared)
      expect(broken.map(({ code, firstFrame, frames }) => [code, firstFrame, frames])).toEqual([
        ["out_of_reach_error", 3, 7],
      ])
      expect(broken[0]?.message).toContain("Frame 3 can't be drawn with resvg: the ellipse at r.")
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("checks a layer's children on the layer's own pixels, as a render draws them", () =>
    Effect.gen(function* () {
      // The disc lies beside the layer's pixels, so the layer leaves it out, and the shadow casts
      // only the layer's picture: resvg draws the frame.
      const Layered = Video.view({
        name: "Layered",
        view: (h) =>
          h.group
            .shadow({ x: -228, y: 0, blur: 0, color: "#FFFFFF" })
            .children(
              h.layer(
                h.rect.geometry({ x: 0, y: 30, width: 80, height: 10 }).style({ fill: "#224466" }),
                h.ellipse.geometry({ cx: 305, cy: 20, rx: 4, ry: 4 }).style({ fill: "#FFFFFF", opacity: 0.5 }),
              ),
            ),
      })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video: { width: 120, height: 80, fps: 10 },
          assets,
          timeline: () => Film.shot(Layered, Effect.sleep("100 millis")),
        }),
      )
      const { broken } = yield* Check.check(prepared)
      expect(broken).toEqual([])
      const scene = yield* prepared.sceneAt(Composition.FrameIndex.make(0))
      const { canvas } = resvgOver(prepared.assets)
      expect((yield* canvas.rgba(scene)).length).toBe(120 * 80 * 4)
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("finds nothing once all of it is declared", () =>
    Effect.gen(function* () {
      const declared = {
        fonts: { ...assets.fonts, Mono: new URL("./fixtures/JetBrainsMono-Medium.ttf", import.meta.url) },
        defaultFont: "Inter",
        images: [Wave],
        sources: [Stripes],
      }
      const report = yield* Check.check(yield* prepare(declared))
      expect(report.undeclared).toEqual([])
      expect(report.broken.map(({ firstFrame }) => firstFrame)).toEqual([7])
    }).pipe(Effect.provide(BunServices.layer)),
  )
})
