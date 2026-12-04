import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Assets, Composition, Film, Pixels, type Scene, Video } from "corte"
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

/** The node at a path as an error names it: a child's index (`.2`), a mask's (`~0`) or an input's (`:0`). */
const nodeAt = (root: Scene.Node, path: string) => {
  // What the last step leads to: a node, or the children of an input.
  let at: Scene.Node | ReadonlyArray<Scene.Node> | undefined = root
  for (const [, step, index] of path.matchAll(/([.~:])(\d+)/g)) {
    const i = Number(index)
    if (at === undefined) return undefined
    if ("kind" in at && at.kind === "group" && step !== ":") at = step === "." ? at.children[i] : at.mask?.[i]
    else if ("kind" in at && at.kind === "pixels" && step === ":") at = at.inputs?.[i]?.children
    else if (!("kind" in at) && step === ".") at = at[i]
    else return undefined
  }
  return at !== undefined && "kind" in at ? at : undefined
}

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

  it.effect("names a node out of reach in a layer or a pixels node's input where it is in the frame", () =>
    Effect.gen(function* () {
      // A shadow cast from more than twice the frame's width away, in the layer's or the input's
      // own pixels, as wide as the frame's.
      const Cast = Video.view({
        name: "Cast",
        view: (h) =>
          h.group
            .shadow({ x: -228, y: 0, blur: 0, color: "#FFFFFF" })
            .children(
              h.rect.geometry({ x: 0, y: 70, width: 120, height: 10 }).style({ fill: "#224466" }),
              h.ellipse.geometry({ cx: 305, cy: 40, rx: 5, ry: 5 }).style({ fill: "#FFFFFF", opacity: 0.5 }),
            ),
      })
      const Layered = Video.view({
        name: "Layered",
        view: (h) =>
          h.group(
            h.rect.geometry({ x: 0, y: 0, width: 120, height: 80 }).style({ fill: "#000000" }),
            h.layer(h.group(h.rect.geometry({ x: 0, y: 0, width: 10, height: 10 }), Cast(h, {}))),
          ),
      })
      const Fed = Video.view({
        name: "Fed",
        view: (h) =>
          h.pixels
            .source(Stripes.with({}))
            .geometry({ x: 0, y: 0, width: 120, height: 80 })
            .children(h.texture.name("in").geometry({ width: 120, height: 80 }).children(Cast(h, {}))),
      })
      for (const view of [Layered, Fed]) {
        const prepared = yield* Composition.prepare(
          Film.composition({
            video: { width: 120, height: 80, fps: 10 },
            assets: { ...assets, sources: [Stripes] },
            timeline: () => Film.shot(view, Effect.sleep("100 millis")),
          }),
        )
        const { broken } = yield* Check.check(prepared)
        expect(broken.map(({ code }) => code)).toEqual(["out_of_reach_error"])
        const path = /the ellipse at (\S+) /.exec(broken[0]?.message ?? "")?.[1] ?? ""
        const scene = yield* prepared.sceneAt(Composition.FrameIndex.make(0))
        expect(nodeAt(scene.root, path)?.kind).toBe("ellipse")
        // Its box is in the pixels it's drawn on, and the message says which.
        expect(broken[0]?.message).toContain(
          view === Fed ? "twice the size of the pixels node's input it's in" : "twice the size of the frame",
        )
      }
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

  it.effect("doesn't report what a stack holds past its box where its clip cuts it off", () =>
    Effect.gen(function* () {
      // A 100 by 40 stack, clipped to its box, holding a 100 by 100 rect: what runs past it isn't drawn.
      const Cropped = Video.view({
        name: "Cropped",
        view: (h) =>
          h.group.translateBy({ x: 10, y: 10 }).children(
            h.stack
              .size({ width: 100, height: 40 })
              .clip({ x: 0, y: 0, width: 100, height: 40 })
              .children(h.rect.geometry({ x: 0, y: 0, width: 100, height: 100 }).style({ fill: "#FFFFFF" })),
            // The same, clipped a little lower than its box: what shows past it is still reported.
            h.group.translateBy({ x: 0, y: 60 }).children(
              h.stack
                .size({ width: 100, height: 40 })
                .clip({ x: 0, y: 0, width: 100, height: 50 })
                .children(h.rect.geometry({ x: 0, y: 0, width: 100, height: 100 }).style({ fill: "#FFFFFF" })),
            ),
          ),
      })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video: { width: 200, height: 200, fps: 10 },
          assets,
          timeline: () => Film.shot(Cropped, Effect.sleep("0.1 seconds")),
        }),
      )
      const { picture } = yield* Check.check(prepared)
      expect(picture.map(({ code, within }) => [code, within])).toEqual([
        ["stack_overflow", { left: 10, top: 70, right: 110, bottom: 110 }],
      ])
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("doesn't report text that doesn't fit inside a group scaled to nothing", () =>
    Effect.gen(function* () {
      const Collapsed = Video.view({
        name: "Collapsed",
        view: (h) =>
          h.group
            .transform({ scale: 0 })
            .children(
              h.label
                .geometry({ x: 10, y: 20 })
                .style({ fontSize: 20, fill: "#FFFFFF", maxWidth: 1, maxHeight: 1, minFontSize: 20 })
                .children("Hello"),
            ),
      })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video: { width: 200, height: 100, fps: 10 },
          assets,
          timeline: () => Film.shot(Collapsed, Effect.sleep("0.1 seconds")),
        }),
      )
      expect((yield* Check.check(prepared)).picture).toEqual([])
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("doesn't report what a mask lets nothing of through", () =>
    Effect.gen(function* () {
      // A 100 by 40 stack holding what's 100 high, under a mask faded out.
      const Masked = Video.view({
        name: "Masked",
        view: (h) =>
          h.group(
            h.mask(h.rect.geometry({ x: 0, y: 0, width: 200, height: 100 }).style({ fill: "#FFFFFF", opacity: 0 })),
            h.stack
              .size({ width: 100, height: 40 })
              .children(h.rect.geometry({ x: 0, y: 0, width: 100, height: 100 }).style({ fill: "#FFFFFF" })),
          ),
      })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video: { width: 200, height: 100, fps: 10 },
          assets,
          timeline: () => Film.shot(Masked, Effect.sleep("0.1 seconds")),
        }),
      )
      expect((yield* Check.check(prepared)).picture).toEqual([])
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("doesn't report what a stack holds past its box where nothing is drawn, as when it's faded out", () =>
    Effect.gen(function* () {
      // 100 by 40 stacks, each holding what's 100 high but faded out where it runs past the box.
      const Faded = Video.view({
        name: "Faded",
        view: (h) =>
          h.group(
            // A shape faded out.
            h.stack
              .size({ width: 100, height: 40 })
              .children(
                h.rect.geometry({ x: 0, y: 0, width: 100, height: 100 }).style({ fill: "#FFFFFF", opacity: 0 }),
              ),
            // A group faded out.
            h.group
              .translateBy({ x: 0, y: 50 })
              .children(
                h.stack
                  .size({ width: 100, height: 40 })
                  .children(
                    h.group
                      .opacity(0)
                      .children(h.rect.geometry({ x: 0, y: 0, width: 100, height: 100 }).style({ fill: "#FFFFFF" })),
                  ),
              ),
            // A group whose big shape is faded out, and its small one fits.
            h.group
              .translateBy({ x: 0, y: 100 })
              .children(
                h.stack
                  .size({ width: 100, height: 40 })
                  .children(
                    h.group(
                      h.rect.geometry({ x: 0, y: 0, width: 100, height: 100 }).style({ fill: "#FFFFFF", opacity: 0 }),
                      h.rect.geometry({ x: 0, y: 0, width: 20, height: 20 }).style({ fill: "#FFFFFF" }),
                    ),
                  ),
              ),
            // Drawn, the same shape is reported.
            h.group
              .translateBy({ x: 0, y: 150 })
              .children(
                h.stack
                  .size({ width: 100, height: 40 })
                  .children(h.rect.geometry({ x: 0, y: 0, width: 100, height: 100 }).style({ fill: "#FFFFFF" })),
              ),
          ),
      })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video: { width: 200, height: 300, fps: 10 },
          assets,
          timeline: () => Film.shot(Faded, Effect.sleep("0.1 seconds")),
        }),
      )
      const { picture } = yield* Check.check(prepared)
      expect(picture.map(({ code, within }) => [code, within])).toEqual([
        ["stack_overflow", { left: 0, top: 150, right: 100, bottom: 190 }],
      ])
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("reports text that holds still past the frame's edge while what it says changes", () =>
    Effect.gen(function* () {
      // A counter at the right edge, a timecode as wide on every frame, and a counter that grows.
      const Counter = Video.view({
        name: "Counter",
        reads: { time: Video.Time },
        view: (h) => {
          const { frame } = h.reads.time
          return h.group(
            h.label
              .geometry({ x: 190, y: 20 })
              .style({ fontSize: 14, fill: "#FFFFFF" })
              .children(`${100 + frame}`),
            h.label
              .geometry({ x: 10, y: 50 })
              .style({ fontSize: 14, fill: "#FFFFFF", anchor: "end" })
              .children(`00:0${frame}`),
            h.label
              .geometry({ x: 190, y: 80 })
              .style({ fontSize: 14, fill: "#FFFFFF" })
              .children("9".repeat(frame + 1)),
          )
        },
      })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video: { width: 200, height: 100, fps: 10 },
          assets,
          timeline: () => Film.shot(Counter, Effect.sleep("0.5 seconds")),
        }),
      )
      const { picture } = yield* Check.check(prepared)
      // Each from the second frame: the first has no frame before it to hold still on.
      expect(picture.map(({ code, text, firstFrame }) => [code, text, firstFrame])).toEqual([
        ["text_off_frame", "101", 1],
        ["text_off_frame", "00:01", 1],
        ["text_off_frame", "99", 1],
        ["text_off_frame", "102", 2],
        ["text_off_frame", "00:02", 2],
        ["text_off_frame", "999", 2],
        ["text_off_frame", "103", 3],
        ["text_off_frame", "00:03", 3],
        ["text_off_frame", "9999", 3],
        ["text_off_frame", "104", 4],
        ["text_off_frame", "00:04", 4],
        ["text_off_frame", "99999", 4],
      ])
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("tells text that moves slowly across the frame's edge from text that holds still past it", () =>
    Effect.gen(function* () {
      // A quarter of a pixel a frame, over 160 frames: it comes in all along.
      const Slow = Video.view({
        name: "Slow",
        reads: { time: Video.Time },
        view: (h) =>
          h.label
            .geometry({ x: -20 + h.reads.time.frame * 0.25, y: 40 })
            .style({ fontSize: 20, fill: "#FFFFFF" })
            .children("Slowly"),
      })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video: { width: 200, height: 80, fps: 10 },
          assets,
          timeline: () => Film.shot(Slow, Effect.sleep("16 seconds")),
        }),
      )
      expect((yield* Check.check(prepared)).picture).toEqual([])
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("tells text moving under a clip that holds one of its edges still from text that holds still", () =>
    Effect.gen(function* () {
      // Moving right 5 px a frame from 40 px before the frame, inside a clip from 10 px before it:
      // what shows of it starts at the clip on every frame, but the text moves.
      const Clipped = Video.view({
        name: "Clipped",
        reads: { time: Video.Time },
        view: (h) =>
          h.group.clip({ x: -10, y: 0, width: 400, height: 80 }).children(
            h.label
              .geometry({ x: -40 + h.reads.time.frame * 5, y: 40 })
              .style({ fontSize: 20, fill: "#FFFFFF" })
              .children("Sliding in"),
          ),
      })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video: { width: 200, height: 80, fps: 10 },
          assets,
          timeline: () => Film.shot(Clipped, Effect.sleep("0.5 seconds")),
        }),
      )
      expect((yield* Check.check(prepared)).picture).toEqual([])
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("names no shot for what's found while a transition draws two of them", () =>
    Effect.gen(function* () {
      const Long = Video.view({
        name: "Long",
        view: (h) =>
          h.label
            .geometry({ x: 0, y: 20 })
            .style({ fontSize: 16, fill: "#FFFFFF", maxWidth: 30, maxHeight: 20, minFontSize: 14 })
            .children("Much too long to fit"),
      })
      const Empty = Video.view({ name: "Empty", view: (h) => h.group })
      const prepared = yield* Composition.prepare(
        Film.composition({
          video: { width: 200, height: 200, fps: 10 },
          assets,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Long, Effect.sleep("1 second"))
              yield* Film.shot(Empty, Effect.sleep("1 second"), { enter: { kind: "fade", over: "0.4 seconds" } })
            }),
        }),
      )
      // The fade blends frames 8 to 11: the long text there is in neither shot alone.
      const { picture } = yield* Check.check(prepared)
      expect(picture.map(({ code, shot, firstFrame, frames }) => [code, shot, firstFrame, frames])).toEqual([
        ["text_overflow", "Long", 0, 8],
        ["text_overflow", undefined, 8, 4],
      ])
    }).pipe(Effect.provide(BunServices.layer)),
  )
})
