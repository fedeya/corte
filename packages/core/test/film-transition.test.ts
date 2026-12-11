import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Component } from "effect/ui"
import { Easing, Composition, Cut, Film, Footage, Pixels, Scene, Transition, Video } from "corte-video"
import { assets } from "../../../examples/hello-video/settings.ts"
import { services, skiaOver } from "../../../tests/support.ts"

// Programmable transitions between shots: the unified `Transition` catalog (`fade`, `wipe`, `slide`,
// `iris`, `slice`, `zoom`), `Transition.make` custom Effect UI views, SkSL shader transitions,
// 1-bit dither dissolves, and `Transition.easing`.

const video = { width: 40, height: 20, fps: 10 } as const

const Scarlet = Video.view({
  name: "Scarlet",
  view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#FF0000" }),
})
const Navy = Video.view({
  name: "Navy",
  view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#0000FF" }),
})
const White = Video.view({
  name: "White",
  view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#FFFFFF" }),
})
const Black = Video.view({
  name: "Black",
  view: (h) => h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#000000" }),
})

const prepare = <E, R>(film: Composition.Composition<E, R, Composition.NoProps>) => Composition.prepare(film, undefined)

describe("Transition catalog", () => {
  it.effect("opens an iris from a custom point in pixels or percentages and covers the farthest corner", () =>
    Effect.gen(function* () {
      const lookAt = Effect.fnUntraced(function* (at: typeof Scene.Position.Encoded, frame: number) {
        const prepared = yield* prepare(
          Film.composition({
            video,
            assets,
            timeline: () =>
              Effect.gen(function* () {
                yield* Film.shot(Scarlet, Effect.sleep("1 second"))
                yield* Film.shot(Navy, Effect.sleep("1 second"), { transition: Transition.iris("0.4 seconds", { at }) })
              }),
          }),
        )
        return yield* (yield* skiaOver(prepared.assets)).look(
          yield* prepared.sceneAt(Composition.FrameIndex.make(frame)),
        )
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
          Film.composition({
            video,
            assets,
            timeline: () =>
              Effect.gen(function* () {
                yield* Film.shot(Scarlet, Effect.sleep("1 second"))
                yield* Film.shot(Navy, Effect.sleep("1 second"), { transition })
              }),
          }),
        )
        return yield* (yield* skiaOver(prepared.assets)).look(yield* prepared.sceneAt(Composition.FrameIndex.make(10)))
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
        Film.composition({
          video,
          assets,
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
        yield* backInSlice.sceneAt(Composition.FrameIndex.make(8)),
      )
      expect(earlySlice.at(20, 10)).toEqual([255, 0, 0])
      expect(earlySlice.at(20, 0)).toEqual([255, 0, 0])
      expect(earlySlice.at(20, 19)).toEqual([255, 0, 0])
    }).pipe(Effect.provide(services)),
  )
})

describe("Transition.make", () => {
  it.effect("draws a broadcast wipe with custom graphics and typed props across the cut", () =>
    Effect.gen(function* () {
      const timing = Easing.piecewise([
        [0, 0],
        [0.4, 0.65],
        [1, 1],
      ])
      const BroadcastWipe = Transition.make("BroadcastWipe", {
        props: Schema.Struct({ band: Scene.Color, bandWidth: Schema.Finite }),
        reads: { size: Video.Size },
        easing: timing,
        view: (h, { outgoing, incoming, progress }, { band, bandWidth }) => {
          const { width, height } = h.reads.size
          const x = progress * width
          return h.group
            .geometry({ width: "fill", height: "fill" })
            .children(
              outgoing,
              h.group.style({ clip: { x: 0, y: 0, width: x, height } }).children(incoming),
              h.rect
                .geometry({ at: { x, y: 0 }, anchor: { x: "center", y: "start" }, width: bandWidth, height })
                .style({ fill: band }),
            )
        },
      })

      const prepared = yield* prepare(
        Film.composition({
          video,
          assets,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Scarlet, Effect.sleep("1 second"))
              yield* Film.shot(Navy, Effect.sleep("1 second"), {
                transition: BroadcastWipe("0.4 seconds", { band: "#00FF00", bandWidth: 6 }),
              })
            }),
        }),
      )

      // `prepared.scenes` names the transition by its own name.
      expect(prepared.scenes[1]?.transition).toEqual({ name: "BroadcastWipe", startFrame: 8, durationInFrames: 4 })

      expect(prepared.layout?.timing.shots[1]?.transition?.easing).toEqual(timing)
      // Frame 9 is 40% through the transition, and the curve moves the band to 65% of the frame.
      const frame = yield* (yield* skiaOver(prepared.assets)).look(
        yield* prepared.sceneAt(Composition.FrameIndex.make(9)),
      )
      expect(frame.at(4, 10)).toEqual([0, 0, 255])
      expect(frame.at(26, 10)).toEqual([0, 255, 0])
      expect(frame.at(35, 10)).toEqual([255, 0, 0])
    }).pipe(Effect.provide(services)),
  )

  it.effect("places outgoing twice for a split/shears transition and reads time, size, fonts and cut", () =>
    Effect.gen(function* () {
      const seen: Array<{ readonly frame: number; readonly duration: number; readonly shots: number }> = []
      const Shears = Transition.make("Shears", {
        reads: { time: Video.Time, size: Video.Size, fonts: Video.Fonts, cut: Cut.Cut },
        view: (h, { outgoing, incoming, progress }) => {
          const { width, height } = h.reads.size
          seen.push({
            frame: Video.frame(h.reads.time),
            duration: Math.round((h.reads.time.age + h.reads.time.remaining) * h.reads.time.fps),
            shots: h.reads.cut.shots.length,
          })
          const gap = progress * (width / 2)
          return h.group.geometry({ width: "fill", height: "fill" }).children(
            incoming,
            h.group
              .style({ translate: { x: -gap, y: 0 }, clip: { x: 0, y: 0, width: width / 2, height } })
              .children(outgoing),
            h.group
              .style({ translate: { x: gap, y: 0 }, clip: { x: width / 2, y: 0, width: width / 2, height } })
              .children(outgoing),
            // Gold seam marker at the top-centre.
            h.rect
              .geometry({ at: { x: width / 2, y: 0 }, anchor: { x: "center", y: "start" }, width: 4, height: 4 })
              .style({ fill: "#FFD700" }),
          )
        },
      })

      const prepared = yield* prepare(
        Film.composition({
          video,
          assets,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Scarlet, Effect.sleep("1 second"))
              yield* Film.shot(Navy, Effect.sleep("1 second"), { transition: Shears("0.4 seconds") })
            }),
        }),
      )

      const frame = yield* (yield* skiaOver(prepared.assets)).look(
        yield* prepared.sceneAt(Composition.FrameIndex.make(9)),
      )
      // Outer edges still hold both halves of Scarlet, middle reveals Navy, top-centre has the gold marker.
      expect(frame.at(2, 10)).toEqual([255, 0, 0])
      expect(frame.at(37, 10)).toEqual([255, 0, 0])
      expect(frame.at(20, 12)).toEqual([0, 0, 255])
      expect(frame.at(20, 1)).toEqual([255, 215, 0])
      expect(seen).toEqual([{ frame: 1, duration: 4, shots: 2 }])
    }).pipe(Effect.provide(services)),
  )

  it.effect("allows returning a slot directly as root and works inside a Film.nest", () =>
    Effect.gen(function* () {
      const Snap = Transition.make("Snap", {
        view: (_h, { outgoing, incoming, progress }) => (progress < 0.5 ? outgoing : incoming),
      })

      const Outer = Video.view({
        name: "Outer",
        props: Schema.Struct({ clip: Footage.Clip }),
        reads: { time: Video.Time },
        view: (h) => {
          const { clip } = h.props
          return h.video.clip(clip, h.reads.time).geometry({ width: "fill", height: "fill" })
        },
      })

      const prepared = yield* prepare(
        Film.composition({
          video,
          assets,
          timeline: () =>
            Effect.gen(function* () {
              const nested = yield* Film.nest(
                "inner",
                Effect.gen(function* () {
                  yield* Film.shot(Scarlet, Effect.sleep("1 second"))
                  yield* Film.shot(Navy, Effect.sleep("1 second"), { transition: Snap("0.4 seconds") })
                }),
                { size: { width: 40, height: 20 } },
              )
              const clip = yield* Footage.play(nested)
              yield* Film.shot(Outer, Effect.succeed({ clip }), { length: nested.length })
            }),
        }),
      )

      const skia = yield* skiaOver(prepared.assets)
      // Frame 8 (progress = 0.2 < 0.5): outgoing Scarlet; Frame 10 (progress = 0.6 >= 0.5): incoming Navy.
      expect((yield* skia.look(yield* prepared.sceneAt(Composition.FrameIndex.make(8)))).at(20, 10)).toEqual([
        255, 0, 0,
      ])
      expect((yield* skia.look(yield* prepared.sceneAt(Composition.FrameIndex.make(10)))).at(20, 10)).toEqual([
        0, 0, 255,
      ])
    }).pipe(Effect.provide(services)),
  )

  it.effect("dissolves under a 1-bit Dither layer with zero grey pixels", () =>
    Effect.gen(function* () {
      const OneBitDissolve = Transition.make("OneBitDissolve", {
        view: (h, { outgoing, incoming, progress }) =>
          h.layer
            .geometry({ width: "fill", height: "fill" })
            .style({ filters: [Scene.Filter.Dither({ palette: ["#000000", "#FFFFFF"], pattern: "bayer4" })] })
            .children(outgoing, h.group.style({ opacity: progress }).children(incoming)),
      })

      const prepared = yield* prepare(
        Film.composition({
          video,
          assets,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Black, Effect.sleep("1 second"))
              yield* Film.shot(White, Effect.sleep("1 second"), { transition: OneBitDissolve("0.4 seconds") })
            }),
        }),
      )

      const frame = yield* (yield* skiaOver(prepared.assets)).look(
        yield* prepared.sceneAt(Composition.FrameIndex.make(10)),
      )
      let blacks = 0
      let whites = 0
      for (let y = 0; y < video.height; y++) {
        for (let x = 0; x < video.width; x++) {
          const [r, g, b] = frame.at(x, y)
          const isBlack = r === 0 && g === 0 && b === 0
          const isWhite = r === 255 && g === 255 && b === 255
          expect(isBlack || isWhite).toBe(true)
          if (isBlack) blacks++
          if (isWhite) whites++
        }
      }
      // Both black and white dots are present in the 1-bit dithered halftone dissolve.
      expect(blacks).toBeGreaterThan(0)
      expect(whites).toBeGreaterThan(0)
    }).pipe(Effect.provide(services)),
  )

  it.effect("runs a CPU Pixels.source transition reading both outgoing and incoming textures", () =>
    Effect.gen(function* () {
      const CheckerDissolve = Pixels.source("CheckerDissolve", {
        params: Schema.Struct({ progress: Schema.Finite }),
        draw: ({ rgba, width, height }, _params, inputs) => {
          const out = inputs.get("outgoing")
          const inc = inputs.get("incoming")
          if (out === undefined || inc === undefined) return
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const offset = (y * width + x) * 4
              const src = (x + y) % 2 === 0 ? out.rgba : inc.rgba
              rgba.set(src.subarray(offset, offset + 4), offset)
            }
          }
        },
      })

      const PixelTransition = Transition.make("PixelTransition", {
        reads: { size: Video.Size },
        view: (h, { outgoing, incoming, progress }) =>
          h.pixels
            .source(CheckerDissolve.with({ progress }))
            .geometry({ width: "fill", height: "fill" })
            .children(
              h.texture.name("outgoing").geometry(h.reads.size).children(outgoing),
              h.texture.name("incoming").geometry(h.reads.size).children(incoming),
            ),
      })

      const prepared = yield* prepare(
        Film.composition({
          video,
          assets: { ...assets, sources: [CheckerDissolve] },
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Scarlet, Effect.sleep("1 second"))
              yield* Film.shot(Navy, Effect.sleep("1 second"), { transition: PixelTransition("0.4 seconds") })
            }),
        }),
      )

      const frame = yield* (yield* skiaOver(prepared.assets)).look(
        yield* prepared.sceneAt(Composition.FrameIndex.make(10)),
      )
      expect(frame.at(0, 0)).toEqual([255, 0, 0])
      expect(frame.at(1, 0)).toEqual([0, 0, 255])
      expect(frame.at(0, 1)).toEqual([0, 0, 255])
      expect(frame.at(1, 1)).toEqual([255, 0, 0])
    }).pipe(Effect.provide(services)),
  )

  it.effect("runs a SkSL shader transition sampling both outgoing and incoming pictures", () =>
    Effect.gen(function* () {
      // 4x4 Bayer dither-threshold shader dissolve: every pixel comes wholly from outgoing or incoming.
      const BayerDissolve = Pixels.shader("BayerDissolve", {
        params: Schema.Struct({ progress: Schema.Finite }),
        inputs: ["outgoing", "incoming"],
        sksl: `
          uniform shader outgoing;
          uniform shader incoming;
          uniform float2 canvasSize;
          uniform float2 outgoingSize;
          uniform float2 incomingSize;
          uniform float progress;

          float bayer4(float2 p) {
            int x = int(mod(floor(p.x), 4.0));
            int y = int(mod(floor(p.y), 4.0));
            float4 row = y == 0 ? float4(0, 8, 2, 10)
                       : y == 1 ? float4(12, 4, 14, 6)
                       : y == 2 ? float4(3, 11, 1, 9)
                                : float4(15, 7, 13, 5);
            float value = x == 0 ? row.x : x == 1 ? row.y : x == 2 ? row.z : row.w;
            return (value + 0.5) / 16.0;
          }
          half4 main(float2 p) {
            float2 uv = p / canvasSize;
            return bayer4(p) < progress ? incoming.eval(uv * incomingSize) : outgoing.eval(uv * outgoingSize);
          }
        `,
      })

      const ShaderDissolve = Transition.make("ShaderDissolve", {
        reads: { size: Video.Size },
        view: (h, { outgoing, incoming, progress }) =>
          h.pixels
            .source(BayerDissolve.with({ progress }))
            .geometry({ width: "fill", height: "fill" })
            .children(
              h.texture.name("outgoing").geometry(h.reads.size).children(outgoing),
              h.texture.name("incoming").geometry(h.reads.size).children(incoming),
            ),
      })

      const prepared = yield* prepare(
        Film.composition({
          video,
          assets: { ...assets, sources: [BayerDissolve] },
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Scarlet, Effect.sleep("1 second"))
              yield* Film.shot(Navy, Effect.sleep("1 second"), { transition: ShaderDissolve("0.4 seconds") })
            }),
        }),
      )

      const frame = yield* (yield* skiaOver(prepared.assets)).look(
        yield* prepared.sceneAt(Composition.FrameIndex.make(10)),
      )
      let reds = 0
      let blues = 0
      for (let y = 0; y < video.height; y++) {
        for (let x = 0; x < video.width; x++) {
          const [r, g, b] = frame.at(x, y)
          const isRed = r === 255 && g === 0 && b === 0
          const isBlue = r === 0 && g === 0 && b === 255
          expect(isRed || isBlue).toBe(true)
          if (isRed) reds++
          if (isBlue) blues++
        }
      }
      expect(reds).toBeGreaterThan(0)
      expect(blues).toBeGreaterThan(0)
    }).pipe(Effect.provide(services)),
  )
})

describe("transition validation and typing", () => {
  it("guards genuine Transition values with Transition.isTransition", () => {
    const fade = Transition.fade("0.5 seconds")
    const eased = fade.pipe(Transition.easing(Easing.linear))
    expect(Transition.isTransition(fade)).toBe(true)
    expect(Transition.isTransition(eased)).toBe(true)
    expect(eased.easing).toEqual(Easing.linear)
    expect(fade.easing).toEqual(Easing.easeInOut)
    expect(Transition.isTransition({ name: "fade", over: "0.5 seconds" })).toBe(false)
    expect(Transition.isTransition(null)).toBe(false)
  })

  it.effect("supports constructor-defaulted props and UndefinedOr props (omitted and explicit undefined)", () =>
    Effect.gen(function* () {
      const Defaulted = Transition.make("Defaulted", {
        props: Schema.Struct({ band: Scene.Color.pipe(Schema.withConstructorDefault(Effect.succeed("#00FF00"))) }),
        view: (h, { outgoing, incoming }, { band }) =>
          h.group
            .geometry({ width: "fill", height: "fill" })
            .children(
              outgoing,
              incoming,
              h.rect.geometry({ at: { x: 0, y: 0 }, width: 6, height: 20 }).style({ fill: band }),
            ),
      })

      const Maybe = Transition.make("Maybe", {
        props: Schema.UndefinedOr(Scene.Color),
        view: (h, { outgoing, incoming }, color) =>
          h.group
            .geometry({ width: "fill", height: "fill" })
            .children(
              outgoing,
              incoming,
              color === undefined
                ? null
                : h.rect.geometry({ at: { x: 0, y: 0 }, width: 6, height: 20 }).style({ fill: color }),
            ),
      })

      const prepared = yield* prepare(
        Film.composition({
          video,
          assets,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Scarlet, Effect.sleep("1 second"))
              // Omitted props use the constructor default `#00FF00`.
              yield* Film.shot(Navy, Effect.sleep("1 second"), { transition: Defaulted("0.4 seconds") })
              // Explicit `undefined` on `Schema.UndefinedOr` succeeds without turning into `{}`.
              yield* Film.shot(White, Effect.sleep("1 second"), { transition: Maybe("0.4 seconds", undefined) })
              // Omitted `props` on `Schema.UndefinedOr` also stays `undefined`.
              yield* Film.shot(Black, Effect.sleep("1 second"), { transition: Maybe("0.4 seconds") })
            }),
        }),
      )
      const skia = yield* skiaOver(prepared.assets)
      expect((yield* skia.look(yield* prepared.sceneAt(Composition.FrameIndex.make(10)))).at(2, 10)).toEqual([
        0, 255, 0,
      ])
      expect((yield* skia.look(yield* prepared.sceneAt(Composition.FrameIndex.make(20)))).at(2, 10)).toEqual([
        255, 255, 255,
      ])
      expect((yield* skia.look(yield* prepared.sceneAt(Composition.FrameIndex.make(30)))).at(2, 10)).toEqual([0, 0, 0])
    }).pipe(Effect.provide(services)),
  )

  it.effect("refuses duplicate transition names with DuplicateNameError", () =>
    Effect.gen(function* () {
      const First = Transition.make("Same", { view: (h, { outgoing, incoming }) => h.group(outgoing, incoming) })
      const Second = Transition.make("Same", { view: (h, { outgoing, incoming }) => h.group(incoming, outgoing) })
      const error = yield* Effect.flip(
        Film.layout(
          Effect.gen(function* () {
            yield* Film.shot(Scarlet, Effect.sleep("1 second"))
            yield* Film.shot(Navy, Effect.sleep("1 second"), { transition: First("0.2 seconds") })
            yield* Film.shot(White, Effect.sleep("1 second"), { transition: Second("0.2 seconds") })
          }),
        ),
      )
      expect(error.reason).toMatchObject({ _tag: "DuplicateNameError", kind: "transition", named: "Same" })

      // Built-ins are ordinary Transition.make values, so colliding with Transition.fade in the same
      // film fails with the same DuplicateNameError.
      const CustomFade = Transition.make("fade", { view: (h, { outgoing, incoming }) => h.group(outgoing, incoming) })
      const clash = yield* Effect.flip(
        Film.layout(
          Effect.gen(function* () {
            yield* Film.shot(Scarlet, Effect.sleep("1 second"))
            yield* Film.shot(Navy, Effect.sleep("1 second"), { transition: Transition.fade("0.2 seconds") })
            yield* Film.shot(White, Effect.sleep("1 second"), { transition: CustomFade("0.2 seconds") })
          }),
        ),
      )
      expect(clash.reason).toMatchObject({ _tag: "DuplicateNameError", kind: "transition", named: "fade" })
    }),
  )

  it.effect("refuses invalid props, bad easing, empty names, and forged values", () =>
    Effect.gen(function* () {
      const NeedsColor = Transition.make("NeedsColor", {
        props: Schema.Struct({ color: Scene.Color }),
        view: (h, { outgoing, incoming }) => h.group(outgoing, incoming),
      })
      // @ts-expect-error empty transition name is rejected at compile time
      const Unnamed = Transition.make("", { view: (h, { outgoing, incoming }) => h.group(outgoing, incoming) })
      const runBadTransition = (transition: Transition.Transition) =>
        Effect.flip(
          Film.layout(
            Effect.gen(function* () {
              yield* Film.shot(Scarlet, Effect.sleep("1 second"))
              yield* Film.shot(Navy, Effect.sleep("1 second"), { transition })
            }),
          ),
        )
      const errors = yield* Effect.all([
        // @ts-expect-error runtime guard for invalid edge
        runBadTransition(Transition.wipe("0.4 seconds", { from: "diagonal" })),
        // @ts-expect-error excess property is rejected at runtime as well as compile time
        runBadTransition(Transition.wipe("0.4 seconds", { from: "left", direction: "right" })),
        runBadTransition(Transition.iris("0.4 seconds", { at: { x: Number.NaN, y: 0 } })),
        runBadTransition(Transition.slice("0.4 seconds", { angle: Number.POSITIVE_INFINITY })),
        runBadTransition(Transition.zoom("0.4 seconds", { scale: 0 })),
        // @ts-expect-error easing is a curve value
        runBadTransition(Transition.fade("0.4 seconds").pipe(Transition.easing("nope"))),
        runBadTransition(NeedsColor("0.4 seconds", { color: "not-a-color" })),
        runBadTransition(Unnamed("0.4 seconds")),
        // @ts-expect-error runtime guard for forged/non-transition value
        runBadTransition({ name: "fade", over: "0.4 seconds" }),
      ])
      for (const error of errors) {
        expect(error.reason).toMatchObject({ _tag: "InvalidValueError", what: "transition" })
      }

      // Invalid scene drawn inside a transition blames the transition by name (not "CutProvider").
      const BrokenWipe = Transition.make("BrokenWipe", {
        view: (h, { outgoing, incoming }) => h.group.style({ opacity: Number.NaN }).children(outgoing, incoming),
      })
      const brokenPrepared = yield* prepare(
        Film.composition({
          video,
          assets,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Scarlet, Effect.sleep("1 second"))
              yield* Film.shot(Navy, Effect.sleep("1 second"), { transition: BrokenWipe("0.4 seconds") })
            }),
        }),
      )
      const brokenErr = yield* Effect.flip(brokenPrepared.sceneAt(Composition.FrameIndex.make(10)))
      expect(brokenErr.message).toContain('"BrokenWipe"')
      expect(brokenErr.message).not.toContain('"CutProvider"')

      // Sub-frame transitions omitted from `prepared.scenes` do not execute in `sceneAt`.
      let ranSubFrame = false
      const SubFrameProbe = Transition.make("SubFrameProbe", {
        view: (h, { outgoing, incoming }) => {
          ranSubFrame = true
          return h.group(outgoing, incoming)
        },
      })
      const subFramePrepared = yield* prepare(
        Film.composition({
          video,
          assets,
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(Scarlet, Effect.sleep("1 second"))
              yield* Film.shot(Navy, Effect.sleep("1 second"), { transition: SubFrameProbe("1 nano") })
            }),
        }),
      )
      expect(subFramePrepared.scenes[1]?.transition).toBeUndefined()
      yield* subFramePrepared.sceneAt(Composition.FrameIndex.make(10))
      expect(ranSubFrame).toBe(false)
    }).pipe(Effect.provide(services)),
  )

  it("checks transition props, options, and reads at compile time", () => {
    const NeedsProps = Transition.make("NeedsProps", {
      props: Schema.Struct({ color: Scene.Color }),
      view: (h, { outgoing, incoming }, { color }) =>
        h.group(outgoing, incoming, h.rect.geometry({ width: 10, height: 10 }).style({ fill: color })),
    })
    const NoProps = Transition.make("NoProps", { view: (h, { outgoing, incoming }) => h.group(outgoing, incoming) })

    const validNoProps: Transition.Transition = NoProps("0.5 seconds")
    const validWithProps: Transition.Transition = NeedsProps("0.5 seconds", { color: "#FFF" })
    const validIris: Transition.Transition = Transition.iris("0.5 seconds", { at: { x: "25%", y: 100 } })

    // @ts-expect-error transition with required props must pass them
    const missingProps: Transition.Transition = NeedsProps("0.5 seconds")
    // @ts-expect-error fade takes no props
    const extraProps: Transition.Transition = Transition.fade("0.5 seconds", { at: { x: 0, y: 0 } })
    // @ts-expect-error `at` is only valid on `iris`
    const badWipeProp: Transition.Transition = Transition.wipe("0.5 seconds", { at: { x: 0, y: 0 } })

    const Secret = Component.sharedKey({ name: "Secret", schema: Schema.String })
    // @ts-expect-error transition cannot read arbitrary shared keys
    Transition.make("IllegalReads", {
      reads: { secret: Secret },
      view: (h, { outgoing }) => h.group(outgoing, h.label.children(h.reads.secret)),
    })

    expect([validNoProps, validWithProps, validIris, missingProps, extraProps, badWipeProp].length).toBe(6)
  })
})
