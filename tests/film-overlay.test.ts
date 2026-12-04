import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema, type Scope } from "effect"
import { assets } from "../examples/hello-video/settings.ts"
import { Composition, Film, Moment, type Scene, Video } from "corte"

// A view drawn over the shots for as long as the Scope it started in: a logo all film long, a name
// for one shot, stacked in the order they started, outside the shots' transitions.

const video = { width: 80, height: 40, fps: 10 }

const texts = (node: Scene.Node): ReadonlyArray<string> =>
  node.kind === "group" ? node.children.flatMap(texts) : node.kind === "text" ? [node.text] : []
// The opacity each text is drawn at, through every group above it.
const opacities = (node: Scene.Node, above = 1): ReadonlyArray<readonly [string, number]> => {
  const own = above * ("opacity" in node && typeof node.opacity === "number" ? node.opacity : 1)
  if (node.kind === "group") return node.children.flatMap((child) => opacities(child, own))
  return node.kind === "text" ? [[node.text, Number(own.toFixed(3))]] : []
}

const label = (text: string) =>
  Video.view({ name: text, view: (h) => h.label.geometry({ x: 0, y: 10 }).children(text) })
const A = label("A")
const B = label("B")
const Logo = label("LOGO")
const Name = Video.view({
  name: "Name",
  props: Schema.Struct({ name: Schema.String }),
  view: (h, { name }) => h.label.geometry({ x: 0, y: 30 }).children(name),
})
// Its own frame, as its Video.Time counts it.
const Clock = Video.view({
  name: "Clock",
  reads: { time: Video.Time },
  view: (h) => h.label.geometry({ x: 0, y: 20 }).children(`frame ${h.reads.time.frame}`),
})

const seconds = (moment: Moment.Moment) => Number(Moment.toSeconds(moment).toFixed(6))

const prepare = <E>(timeline: Effect.Effect<void, E, Film.Timeline | Scope.Scope>) =>
  Composition.prepare(Film.composition({ video, assets, timeline: () => timeline }))

const at = (prepared: Composition.Prepared<unknown>, frame: number) =>
  Effect.map(prepared.sceneAt(Composition.FrameIndex.make(frame)), ({ root }) => root)

describe("Film.overlay", () => {
  it.effect("draws a logo once over a fade, whole, all film long", () =>
    Effect.gen(function* () {
      const prepared = yield* prepare(
        Effect.gen(function* () {
          yield* Film.overlay(Logo)
          yield* Film.shot(A, Effect.sleep("1 second"))
          yield* Film.shot(B, Effect.sleep("1 second"), { enter: { kind: "fade", over: "0.4 seconds" } })
        }),
      )
      // Frame 10 is the fade's middle: both shots, blended, and the logo over them, once, whole.
      const fading = opacities(yield* at(prepared, 10))
      expect(fading.filter(([text]) => text === "LOGO")).toEqual([["LOGO", 1]])
      expect(fading.map(([text]) => text)).toEqual(["A", "B", "LOGO"])
      for (const frame of [0, 5, 19]) expect(texts(yield* at(prepared, frame)).at(-1)).toBe("LOGO")
      const overlays = prepared.layout?.timing.overlays ?? []
      expect(overlays.map(({ key, start, end }) => [key, seconds(start), seconds(end)])).toEqual([["LOGO", 0, 2]])
      expect(prepared.warnings).toEqual([])
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("lasts for its shot's Scope, or until it's stopped, stacked in the order they started", () =>
    Effect.gen(function* () {
      const prepared = yield* prepare(
        Effect.gen(function* () {
          yield* Film.shot(
            A,
            Effect.gen(function* () {
              yield* Film.overlay(Name, { props: { name: "Ada" } })
              yield* Effect.sleep("0.5 seconds")
              const logo = yield* Film.overlay(Logo)
              yield* Effect.sleep("0.3 seconds")
              yield* logo.stop
              // Stopped again, nothing changes.
              yield* Effect.sleep("0.2 seconds")
              yield* logo.stop
            }),
          )
          yield* Film.shot(B, Effect.sleep("1 second"))
        }),
      )
      expect(texts(yield* at(prepared, 2))).toEqual(["A", "Ada"])
      expect(texts(yield* at(prepared, 6))).toEqual(["A", "Ada", "LOGO"])
      expect(texts(yield* at(prepared, 9))).toEqual(["A", "Ada"])
      // The shot's Scope closed at its cut: the name is gone with it.
      expect(texts(yield* at(prepared, 10))).toEqual(["B"])
      const overlays = prepared.layout?.timing.overlays ?? []
      expect(overlays.map(({ key, start, end, props }) => [key, seconds(start), seconds(end), props])).toEqual([
        ["Name", 0, 1, { name: "Ada" }],
        ["LOGO", 0.5, 0.8, {}],
      ])
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("counts its Video.Time from its own start, and stays out of a still", () =>
    Effect.gen(function* () {
      const prepared = yield* prepare(
        Effect.gen(function* () {
          yield* Film.shot(A, Effect.sleep("1 second"))
          yield* Film.shot(
            B,
            Effect.gen(function* () {
              yield* Effect.sleep("0.3 seconds")
              yield* Film.overlay(Clock)
              yield* Effect.sleep("0.7 seconds")
            }),
          )
        }),
      )
      expect(texts(yield* at(prepared, 13))).toEqual(["B", "frame 0"])
      expect(texts(yield* at(prepared, 16))).toEqual(["B", "frame 3"])
      const still = yield* Film.still(prepared, B, { at: "0.5 seconds" })
      expect(texts(still.root)).toEqual(["B"])
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("ends with the film, warns of one started past it, and fails two with one key", () =>
    Effect.gen(function* () {
      const prepared = yield* prepare(
        Effect.gen(function* () {
          yield* Film.overlay(Logo)
          yield* Film.shot(A, Effect.sleep("1 second"))
          // Past the last shot: the film has ended.
          yield* Effect.sleep("1 second")
          yield* Film.overlay(Clock)
          yield* Effect.sleep("1 second")
        }),
      )
      const overlays = prepared.layout?.timing.overlays ?? []
      expect(overlays.map(({ key, start, end }) => [key, seconds(start), seconds(end)])).toEqual([["LOGO", 0, 1]])
      expect(prepared.warnings.map(({ message }) => message)).toContain(
        `The overlay "Clock" starts at 2 s, at or past the film's end, so it's never seen: start it sooner, or let a shot run past it`,
      )
      // A film that ends between two frames: on at its end, it's on its last frame, as the last shot is.
      const between = yield* prepare(Effect.andThen(Film.overlay(Logo), Film.shot(A, Effect.sleep("1.05 seconds"))))
      expect(between.video.durationInFrames).toBe(11)
      expect(texts(yield* at(between, 10))).toEqual(["A", "LOGO"])
      const twice = yield* Effect.flip(
        Film.layout(
          Effect.gen(function* () {
            yield* Film.overlay(Logo)
            yield* Film.shot(A, Effect.andThen(Film.overlay(Logo), Effect.sleep("1 second")))
          }),
        ),
      )
      expect(twice.reason).toMatchObject({ _tag: "DuplicateOverlayError", key: "LOGO" })
      expect(twice.message).toBe(
        'Two overlays have the key "LOGO": give each a key of its own, Film.overlay(view, { key })',
      )
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("refuses props that don't encode, where they're given", () =>
    Effect.gen(function* () {
      const Count = Video.view({
        name: "Count",
        props: Schema.Struct({ count: Schema.Finite }),
        view: (h, { count }) => h.label.geometry({ x: 0, y: 0 }).children(String(count)),
      })
      const error = yield* Effect.flip(
        Film.layout(
          Film.shot(A, Effect.andThen(Film.overlay(Count, { props: { count: Number.NaN } }), Effect.sleep("1 second"))),
        ),
      )
      expect(error.reason).toMatchObject({ _tag: "InvalidValueError", what: "overlay", shot: "A" })
    }),
  )
})
