import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Assets, Composition, Film, Pixels, Video } from "corte"
import { assets } from "../examples/hello-video/settings.ts"
import * as Check from "../packages/cli/src/check.ts"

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

  it.effect(
    "names text and stacks that don't fit their boxes, and text cut by the frame's edge, until they're fixed",
    () =>
      Effect.gen(function* () {
        const Poster = (fixed: boolean) =>
          Video.view({
            name: "Poster",
            reads: { time: Video.Time },
            view: (h) => {
              const { frame } = h.reads.time
              // From frame 5 to 14, a title too long for its box, in a scaled group.
              const title =
                frame >= 5 && frame < 15 && !fixed
                  ? "A title much too long for this box, which keeps going and going on"
                  : "A title"
              return h.group(
                h.group
                  .translateBy({ x: 20, y: 10 })
                  .transform({ scale: 1.5 })
                  .children(
                    h.stack
                      .size({ width: 120, height: 40 })
                      .children(
                        h.label
                          .geometry({ x: 0, y: 0 })
                          .style({ fontSize: 16, fill: "#FFFFFF", maxHeight: 40, minFontSize: 12 })
                          .children(title),
                      ),
                  ),
                // A label wrapped to fit, and one that enters across the left edge: nothing to report.
                h.label
                  .geometry({ x: 20, y: 120 })
                  .style({ fontSize: 14, fill: "#FFFFFF", maxWidth: 120 })
                  .children("Wrapped, as it should be, inside the frame"),
                h.label
                  .geometry({ x: -150 + frame * 12, y: 160 })
                  .style({ fontSize: 14, fill: "#FFFFFF" })
                  .children("Coming in"),
                // One that holds still inside the frame, but nearer its edge than the safe area allows.
                h.label
                  .geometry({ x: fixed ? 30 : 4, y: 60 })
                  .style({ fontSize: 12, fill: "#FFFFFF" })
                  .children("Near the edge"),
                // One that holds still past the right edge.
                h.label
                  .geometry({ x: fixed ? 200 : 280, y: 100 })
                  .style({ fontSize: 14, fill: "#FFFFFF" })
                  .children("Cut off"),
                // One whose words are inside the safe area, with only its box's padding past it.
                h.label
                  .geometry({ x: 20, y: 140 })
                  .style({ fontSize: 12, fill: "#FFFFFF", box: { fill: "#AA00AA", padding: { x: 8, y: 4 } } })
                  .children("Tagged"),
              )
            },
          })
        const checked = (fixed: boolean) =>
          Composition.prepare(
            Film.composition({
              video: { width: 320, height: 180, fps: 10 },
              assets,
              timeline: () => Film.shot(Poster(fixed), Effect.sleep("2 seconds")),
            }),
          ).pipe(Effect.flatMap((prepared) => Check.check(prepared, { safeArea: 0.05 })))

        const { picture } = yield* checked(false)
        expect(
          picture.map(({ code, severity, text, firstFrame, lastFrame, frames }) => [
            code,
            severity,
            text,
            firstFrame,
            lastFrame,
            frames,
          ]),
        ).toEqual([
          ["text_off_safe_area", "warning", "Near the edge", 1, 19, 19],
          ["text_off_frame", "warning", "Cut off", 1, 19, 19],
          ["stack_overflow", "error", undefined, 5, 14, 10],
          ["text_overflow", "error", "A title much too long for this box, which keeps going and going on", 5, 14, 10],
        ])
        const overflow = picture.find(({ code }) => code === "text_overflow")
        expect(overflow?.message).toContain("doesn't fit its maxWidth and maxHeight even at 12.0 px")
        // Measured where the scaled group draws it: from 20, 10 in the frame, 1.5 times as big.
        expect(overflow?.box.left).toBeCloseTo(20, 0)
        expect(overflow?.box.right).toBeLessThanOrEqual(20 + 120 * 1.5 + 1)
        expect(overflow?.box.bottom).toBeGreaterThan(10 + 40 * 1.5)
        expect(picture.find(({ code }) => code === "stack_overflow")?.within).toEqual({
          left: 20,
          top: 10,
          right: 200,
          bottom: 70,
        })
        expect(picture.find(({ code }) => code === "text_off_frame")?.message).toMatch(
          /^Text "Cut off" at r\.[\d.]+ runs past the frame's right by \d+ px/,
        )

        // Fixed, the same check finds nothing.
        expect((yield* checked(true)).picture).toEqual([])
      }).pipe(Effect.provide(BunServices.layer)),
  )
})
