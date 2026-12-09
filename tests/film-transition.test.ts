import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Schema } from "effect"
import { Component } from "effect/ui"
import { Captions, Composition, Cut, Film, Footage, Pixels, Scene, Speech, Video } from "corte-video"
import { assets } from "../examples/hello-video/settings.ts"
import { services, skiaOver, withGpu } from "./support.ts"

// Programmable transitions between shots: configurable built-ins (iris origin, wipe/slide direction,
// slice angle, zoom scale, easing), custom Effect UI transition views (`Film.transition`), WGSL
// shader transitions, 1-bit dither dissolves, and shot-scoped captions (`captions: { over: "shot" }`).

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

describe("configurable built-in transitions", () => {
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
                yield* Film.shot(Navy, Effect.sleep("1 second"), { enter: { kind: "iris", at, over: "0.4 seconds" } })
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

  it.effect("wipes and slides from any edge, slices at any angle, zooms from a custom scale, and eases", () =>
    Effect.gen(function* () {
      const middle = Effect.fnUntraced(function* (enter: Film.Enter) {
        const prepared = yield* prepare(
          Film.composition({
            video,
            assets,
            timeline: () =>
              Effect.gen(function* () {
                yield* Film.shot(Scarlet, Effect.sleep("1 second"))
                yield* Film.shot(Navy, Effect.sleep("1 second"), { enter })
              }),
          }),
        )
        return yield* (yield* skiaOver(prepared.assets)).look(yield* prepared.sceneAt(Composition.FrameIndex.make(10)))
      })

      // Wipe from right: right side is Navy, left side is still Scarlet.
      const wipeRight = yield* middle({ kind: "wipe", from: "right", over: "0.4 seconds" })
      expect(wipeRight.at(37, 10)).toEqual([0, 0, 255])
      expect(wipeRight.at(2, 10)).toEqual([255, 0, 0])

      // Wipe from bottom: bottom is Navy, top is Scarlet.
      const wipeBottom = yield* middle({ kind: "wipe", from: "bottom", over: "0.4 seconds" })
      expect(wipeBottom.at(20, 18)).toEqual([0, 0, 255])
      expect(wipeBottom.at(20, 2)).toEqual([255, 0, 0])

      // Slide from left: incoming enters from the left pushing outgoing to the right.
      const slideLeft = yield* middle({ kind: "slide", from: "left", over: "0.4 seconds" })
      expect(slideLeft.at(2, 10)).toEqual([0, 0, 255])
      expect(slideLeft.at(37, 10)).toEqual([255, 0, 0])

      // Slide from bottom: incoming rises from the bottom pushing outgoing upward.
      const slideBottom = yield* middle({ kind: "slide", from: "bottom", over: "0.4 seconds" })
      expect(slideBottom.at(20, 18)).toEqual([0, 0, 255])
      expect(slideBottom.at(20, 2)).toEqual([255, 0, 0])

      // Horizontal slice (angle 0): top and bottom halves part vertically, revealing Navy in the middle band.
      const sliceHoriz = yield* middle({ kind: "slice", angle: 0, over: "0.4 seconds" })
      expect(sliceHoriz.at(20, 10)).toEqual([0, 0, 255])
      expect(sliceHoriz.at(20, 0)).toEqual([255, 0, 0])
      expect(sliceHoriz.at(20, 19)).toEqual([255, 0, 0])

      // Zoom from custom scale with overshooting easing (`backOut`) stays valid and blends cleanly.
      const zoom = yield* middle({ kind: "zoom", scale: 0.6, easing: "backOut", over: "0.4 seconds" })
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
                enter: { kind: "slice", angle: 0, easing: "backIn", over: "0.4 seconds" },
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

describe("Film.transition", () => {
  it.effect("draws a broadcast wipe with custom graphics and typed props across the cut", () =>
    Effect.gen(function* () {
      const BroadcastWipe = Film.transition({
        name: "BroadcastWipe",
        props: Schema.Struct({ band: Scene.Color, bandWidth: Schema.Finite }),
        reads: { size: Video.Size },
        easing: "linear",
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
                enter: { transition: BroadcastWipe.with({ band: "#00FF00", bandWidth: 6 }), over: "0.4 seconds" },
              })
            }),
        }),
      )

      // `prepared.scenes` names the custom transition by its own name.
      expect(prepared.scenes[1]?.transition).toEqual({ kind: "BroadcastWipe", startFrame: 8, durationInFrames: 4 })

      // Mid-transition (frame 9 -> raw = (9 - 8 + 1) / (4 + 1) = 0.4 -> x = 16):
      // left of band is Navy, band at x=16 is green, right of band is Scarlet.
      const frame = yield* (yield* skiaOver(prepared.assets)).look(
        yield* prepared.sceneAt(Composition.FrameIndex.make(9)),
      )
      expect(frame.at(4, 10)).toEqual([0, 0, 255])
      expect(frame.at(16, 10)).toEqual([0, 255, 0])
      expect(frame.at(35, 10)).toEqual([255, 0, 0])
    }).pipe(Effect.provide(services)),
  )

  it.effect("places outgoing twice for a split/shears transition and reads time, size, fonts and cut", () =>
    Effect.gen(function* () {
      const seen: Array<{ readonly frame: number; readonly duration: number; readonly shots: number }> = []
      const Shears = Film.transition({
        name: "Shears",
        reads: { time: Video.Time, size: Video.Size, fonts: Video.Fonts, cut: Cut.Cut },
        view: (h, { outgoing, incoming, progress }) => {
          const { width, height } = h.reads.size
          seen.push({
            frame: h.reads.time.frame,
            duration: h.reads.time.durationInFrames,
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
              yield* Film.shot(Navy, Effect.sleep("1 second"), { enter: { transition: Shears, over: "0.4 seconds" } })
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
      const Snap = Film.transition({
        name: "Snap",
        view: (_h, { outgoing, incoming, progress }) => (progress < 0.5 ? outgoing : incoming),
      })

      const Outer = Video.view({
        name: "Outer",
        props: Schema.Struct({ clip: Footage.Clip }),
        reads: { time: Video.Time },
        view: (h, { clip }) => h.video.clip(clip, h.reads.time).geometry({ width: "fill", height: "fill" }),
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
                  yield* Film.shot(Navy, Effect.sleep("1 second"), { enter: { transition: Snap, over: "0.4 seconds" } })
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
      const OneBitDissolve = Film.transition({
        name: "OneBitDissolve",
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
              yield* Film.shot(White, Effect.sleep("1 second"), {
                enter: { transition: OneBitDissolve, over: "0.4 seconds" },
              })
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

  it.effect("runs a WGSL shader transition sampling both outgoing and incoming textures on the GPU", () =>
    Effect.gen(function* () {
      // 4x4 Bayer dither-threshold shader dissolve: every pixel comes wholly from outgoing or incoming.
      const BayerDissolve = Pixels.shader("BayerDissolve", {
        params: Schema.Struct({ progress: Schema.Finite }),
        inputs: ["outgoing", "incoming"],
        wgsl: `
          fn bayer4(p: vec2u) -> f32 {
            let x = p.x & 3u;
            let y = p.y & 3u;
            let row = array<vec4f, 4>(
              vec4f( 0.0,  8.0,  2.0, 10.0),
              vec4f(12.0,  4.0, 14.0,  6.0),
              vec4f( 3.0, 11.0,  1.0,  9.0),
              vec4f(15.0,  7.0, 13.0,  5.0),
            );
            return (row[y][x] + 0.5) / 16.0;
          }
          fn shade(uv: vec2f) -> vec4f {
            let threshold = bayer4(vec2u(uv * canvas.size));
            let a = sample(outgoing, uv);
            let b = sample(incoming, uv);
            return select(a, b, threshold < params.progress);
          }
        `,
      })

      const ShaderDissolve = Film.transition({
        name: "ShaderDissolve",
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
              yield* Film.shot(Navy, Effect.sleep("1 second"), {
                enter: { transition: ShaderDissolve, over: "0.4 seconds" },
              })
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
    }).pipe(Effect.provide(withGpu)),
  )
})

describe("captions with transitions (captions.over)", () => {
  class Voice extends Speech.Voice<Voice>()("transition/Voice") {}
  const speak = Voice.toLayer({
    speak: (lines: ReadonlyArray<Speech.Voice.Line>) =>
      Effect.succeed(
        lines.map(() => Speech.wav({ sampleRate: 48_000, channels: [new Float32Array(Math.round(48_000 * 0.5))] })),
      ),
  })

  // A solid green caption bar in the middle of the frame so pixel checks are unambiguous.
  const GreenBar = Video.view({
    name: "GreenBar",
    props: Schema.Struct({ caption: Captions.Active }),
    view: (h) => h.rect.geometry({ at: { x: 16, y: 6 }, width: 8, height: 8 }).style({ fill: "#00FF00" }),
  })

  // Transition that shifts outgoing 16px left and hides incoming so we can see whether the caption
  // moved with outgoing (`over: "shot"`) or stayed centred over the film (`over: "film"`).
  const ShiftOutgoing = Film.transition({
    name: "ShiftOutgoing",
    view: (h, { outgoing, incoming }) =>
      h.group
        .geometry({ width: "fill", height: "fill" })
        .children(incoming, h.group.style({ translate: { x: -16, y: 0 } }).children(outgoing)),
  })

  const makeFilm = (over: "film" | "shot", outsideShot = false) =>
    Film.composition({
      video,
      assets,
      captions: { linger: "0.5 seconds", over, draw: Captions.view(GreenBar) },
      timeline: () =>
        Effect.gen(function* () {
          if (outsideShot) {
            yield* Effect.forkScoped(
              Effect.gen(function* () {
                yield* Effect.sleep("0.6 seconds")
                yield* Voice.say("Narration")
              }),
            )
            yield* Film.shot(Scarlet, Effect.sleep("1 second"))
          } else {
            yield* Film.shot(
              Scarlet,
              Effect.gen(function* () {
                yield* Effect.sleep("0.5 seconds")
                yield* Voice.say("Corte!")
              }),
              { length: "1 second" },
            )
          }
          yield* Film.shot(Navy, Effect.sleep("1 second"), {
            enter: { transition: ShiftOutgoing, over: "0.4 seconds" },
          })
        }),
    }).pipe(Composition.provide(speak))

  it.effect("splits/transforms a shot's caption with its shot when captions.over is 'shot'", () =>
    Effect.gen(function* () {
      // With over: "film" (default), the caption stays centred at x=20 above the transition.
      const overFilm = yield* prepare(makeFilm("film"))
      const filmFrame = yield* (yield* skiaOver(overFilm.assets)).look(
        yield* overFilm.sceneAt(Composition.FrameIndex.make(10)),
      )
      expect(filmFrame.at(20, 10)).toEqual([0, 255, 0])
      expect(filmFrame.at(4, 10)).toEqual([255, 0, 0])

      // With over: "shot", the caption belongs to Scarlet (outgoing) and shifts 16px left with it!
      const overShot = yield* prepare(makeFilm("shot"))
      const shotFrame = yield* (yield* skiaOver(overShot.assets)).look(
        yield* overShot.sceneAt(Composition.FrameIndex.make(10)),
      )
      expect(shotFrame.at(4, 10)).toEqual([0, 255, 0])
      expect(shotFrame.at(20, 10)).toEqual([255, 0, 0])

      // Exporting cues is unchanged, and Film.still still draws without captions.
      expect(overShot.captions).toEqual(overFilm.captions)
      const still = yield* (yield* skiaOver(overShot.assets)).look(
        yield* Film.still(overShot, Scarlet, { at: "0.7 seconds" }),
      )
      expect(still.at(20, 10)).toEqual([255, 0, 0])

      // A line spoken outside any shot stays over the film even when over: "shot".
      const outside = yield* prepare(makeFilm("shot", true))
      const outsideFrame = yield* (yield* skiaOver(outside.assets)).look(
        yield* outside.sceneAt(Composition.FrameIndex.make(10)),
      )
      expect(outsideFrame.at(20, 10)).toEqual([0, 255, 0])

      // Linger past a hard cut (and `{ wait: false }` L-cuts) keeps drawing the active caption on
      // the film layer after its shot leaves the screen, matching `prepared.captions`.
      const hardCutLinger = yield* prepare(
        Film.composition({
          video,
          assets,
          captions: { linger: "0.5 seconds", over: "shot", draw: Captions.view(GreenBar) },
          timeline: () =>
            Effect.gen(function* () {
              yield* Film.shot(
                Scarlet,
                Effect.gen(function* () {
                  yield* Effect.sleep("0.5 seconds")
                  yield* Voice.say("Lingering")
                }),
                { length: "1 second" },
              )
              yield* Film.shot(Navy, Effect.sleep("1 second"))
            }),
        }).pipe(Composition.provide(speak)),
      )
      // Frame 12 is on Navy after the hard cut while "Lingering" is still active in `prepared.captions` ([5, 15)).
      const lingerFrame = yield* (yield* skiaOver(hardCutLinger.assets)).look(
        yield* hardCutLinger.sceneAt(Composition.FrameIndex.make(12)),
      )
      expect(lingerFrame.at(20, 10)).toEqual([0, 255, 0])
      expect(lingerFrame.at(2, 10)).toEqual([0, 0, 255])
    }).pipe(Effect.provide(services)),
  )
})

describe("transition validation and typing", () => {
  it.effect("supports constructor-defaulted props and UndefinedOr props with .with(undefined)", () =>
    Effect.gen(function* () {
      const Defaulted = Film.transition({
        name: "Defaulted",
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

      const Maybe = Film.transition({
        name: "Maybe",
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
              // Bare Defaulted without `.with(...)` uses the constructor default `#00FF00`.
              yield* Film.shot(Navy, Effect.sleep("1 second"), {
                enter: { transition: Defaulted, over: "0.4 seconds" },
              })
              // Explicit `.with(undefined)` on `Schema.UndefinedOr` succeeds without turning into `{}`.
              yield* Film.shot(White, Effect.sleep("1 second"), {
                enter: { transition: Maybe.with(undefined), over: "0.4 seconds" },
              })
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
    }).pipe(Effect.provide(services)),
  )

  it.effect("refuses custom transitions named after built-in kinds and bare definitions requiring props", () =>
    Effect.gen(function* () {
      const Shadow = Film.transition({ name: "fade", view: (h, { outgoing, incoming }) => h.group(outgoing, incoming) })
      const shadowError = yield* Effect.flip(
        Film.layout(
          Effect.gen(function* () {
            yield* Film.shot(Scarlet, Effect.sleep("1 second"))
            yield* Film.shot(Navy, Effect.sleep("1 second"), { enter: { transition: Shadow, over: "0.4 seconds" } })
          }),
        ),
      )
      expect(shadowError.reason).toMatchObject({ _tag: "InvalidValueError", what: "transition" })
      expect(shadowError.message).toContain("built-in transition")

      const NeedsColor = Film.transition({
        name: "NeedsColorHint",
        props: Schema.Struct({ color: Scene.Color }),
        view: (h, { outgoing, incoming }) => h.group(outgoing, incoming),
      })
      const bareError = yield* Effect.flip(
        Film.layout(
          Effect.gen(function* () {
            yield* Film.shot(Scarlet, Effect.sleep("1 second"))
            // @ts-expect-error runtime check when `.with(props)` is omitted on a transition with required props
            yield* Film.shot(Navy, Effect.sleep("1 second"), { enter: { transition: NeedsColor, over: "0.4 seconds" } })
          }),
        ),
      )
      expect(bareError.reason).toMatchObject({ _tag: "InvalidValueError", what: "transition" })
      expect(bareError.message).toContain("transition.with(props)")
    }),
  )

  it.effect("refuses duplicate custom transition names with DuplicateNameError", () =>
    Effect.gen(function* () {
      const First = Film.transition({ name: "Same", view: (h, { outgoing, incoming }) => h.group(outgoing, incoming) })
      const Second = Film.transition({ name: "Same", view: (h, { outgoing, incoming }) => h.group(incoming, outgoing) })
      const error = yield* Effect.flip(
        Film.layout(
          Effect.gen(function* () {
            yield* Film.shot(Scarlet, Effect.sleep("1 second"))
            yield* Film.shot(Navy, Effect.sleep("1 second"), { enter: { transition: First, over: "0.2 seconds" } })
            yield* Film.shot(White, Effect.sleep("1 second"), { enter: { transition: Second, over: "0.2 seconds" } })
          }),
        ),
      )
      expect(error.reason).toMatchObject({ _tag: "DuplicateNameError", kind: "transition", named: "Same" })
    }),
  )

  it.effect("refuses invalid built-in options, bad easing, invalid custom props, and invalid captions.over", () =>
    Effect.gen(function* () {
      const NeedsColor = Film.transition({
        name: "NeedsColor",
        props: Schema.Struct({ color: Scene.Color }),
        view: (h, { outgoing, incoming }) => h.group(outgoing, incoming),
      })
      const runBadEnter = (enter: Film.Enter) =>
        Effect.flip(
          Film.layout(
            Effect.gen(function* () {
              yield* Film.shot(Scarlet, Effect.sleep("1 second"))
              yield* Film.shot(Navy, Effect.sleep("1 second"), { enter })
            }),
          ),
        )
      const errors = yield* Effect.all([
        // @ts-expect-error runtime guard for invalid edge
        runBadEnter({ kind: "wipe", from: "diagonal", over: "0.4 seconds" }),
        runBadEnter({ kind: "iris", at: { x: Number.NaN, y: 0 }, over: "0.4 seconds" }),
        runBadEnter({ kind: "slice", angle: Number.POSITIVE_INFINITY, over: "0.4 seconds" }),
        runBadEnter({ kind: "zoom", scale: 0, over: "0.4 seconds" }),
        // @ts-expect-error runtime guard for invalid easing name
        runBadEnter({ kind: "fade", easing: "nope", over: "0.4 seconds" }),
        runBadEnter({ transition: NeedsColor.with({ color: "not-a-color" }), over: "0.4 seconds" }),
        // @ts-expect-error runtime guard for non-transition value
        runBadEnter({ transition: { notATransition: true }, over: "0.4 seconds" }),
      ])
      for (const error of errors) {
        expect(error.reason).toMatchObject({ _tag: "InvalidValueError", what: "transition" })
      }

      // Invalid captions.over
      const badCaptions = yield* Effect.flip(
        prepare(
          Film.composition({
            video,
            assets,
            // @ts-expect-error runtime guard for invalid captions.over
            captions: { over: "somewhere" },
            timeline: () => Film.shot(Scarlet, Effect.sleep(Duration.seconds(1))),
          }),
        ),
      )
      expect(badCaptions).toMatchObject({ _tag: "LayoutError", reason: { _tag: "InvalidValueError", what: "caption" } })
    }).pipe(Effect.provide(services)),
  )

  it("checks transition props, options, and reads at compile time", () => {
    const NeedsProps = Film.transition({
      name: "NeedsProps",
      props: Schema.Struct({ color: Scene.Color }),
      view: (h, { outgoing, incoming }, { color }) =>
        h.group(outgoing, incoming, h.rect.geometry({ width: 10, height: 10 }).style({ fill: color })),
    })
    const NoProps = Film.transition({
      name: "NoProps",
      view: (h, { outgoing, incoming }) => h.group(outgoing, incoming),
    })

    const validNoProps: Film.Enter = { transition: NoProps, over: "0.5 seconds" }
    const validWithProps: Film.Enter = { transition: NeedsProps.with({ color: "#FFF" }), over: "0.5 seconds" }
    const validIris: Film.Enter = { kind: "iris", at: { x: "25%", y: 100 }, over: "0.5 seconds" }

    // @ts-expect-error transition with required props must call `.with(props)`
    const missingWith: Film.Enter = { transition: NeedsProps, over: "0.5 seconds" }
    // @ts-expect-error `at` is only valid on `iris`
    const badOption: Film.Enter = { kind: "fade", at: { x: 0, y: 0 }, over: "0.5 seconds" }
    // @ts-expect-error cannot pass both `kind` and `transition`
    const bothKinds: Film.Enter = { kind: "fade", transition: NoProps, over: "0.5 seconds" }

    const Secret = Component.sharedKey({ name: "Secret", schema: Schema.String })
    // @ts-expect-error transition cannot read arbitrary shared keys
    Film.transition({
      name: "IllegalReads",
      reads: { secret: Secret },
      view: (h, { outgoing }) => h.group(outgoing, h.label.children(h.reads.secret)),
    })

    expect([validNoProps, validWithProps, validIris, missingWith, badOption, bothKinds].length).toBe(6)
  })
})
