import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema, type Scope } from "effect"
import { assets } from "../../../examples/hello-video/settings.ts"
import { Composition, Film, Moment, type Scene, Transition, Video } from "corte-video"
import { services } from "../../../tests/support.ts"

// A view drawn over the shots for as long as the Scope it started in: a logo all film long, a name
// for one shot, stacked in the order they started, outside the shots' transitions.

const video = { width: 80, height: 40, fps: 10 }

const texts = (node: Scene.Node): ReadonlyArray<string> =>
  node._tag === "Group" ? node.children.flatMap(texts) : node._tag === "Text" ? [node.text] : []
// The opacity each text is drawn at, through every group above it.
const opacities = (node: Scene.Node, above = 1): ReadonlyArray<readonly [string, number]> => {
  const own = above * ("opacity" in node && typeof node.opacity === "number" ? node.opacity : 1)
  if (node._tag === "Group") return node.children.flatMap((child) => opacities(child, own))
  return node._tag === "Text" ? [[node.text, Number(own.toFixed(3))]] : []
}

const label = (text: string) =>
  Video.view({
    name: text,
    view: (h) => h.label.geometry({ at: { x: 0, y: 10 }, anchor: { y: "baseline" } }).children(text),
  })
const A = label("A")
const B = label("B")
const Logo = label("LOGO")
const Name = Video.view({
  name: "Name",
  props: Schema.Struct({ name: Schema.String }),
  view: (h) => {
    const { name } = h.props
    return h.label.geometry({ at: { x: 0, y: 30 }, anchor: { y: "baseline" } }).children(name)
  },
})
// Its own frame, as its Video.Time counts it.
const Clock = Video.view({
  name: "Clock",
  reads: { time: Video.Time },
  view: (h) =>
    h.label.geometry({ at: { x: 0, y: 20 }, anchor: { y: "baseline" } }).children(`frame ${Video.frame(h.reads.time)}`),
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
          yield* Film.shot(B, Effect.sleep("1 second"), { transition: Transition.fade("0.4 seconds") })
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
    }).pipe(Effect.provide(services)),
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
    }).pipe(Effect.provide(services)),
  )

  it.effect("counts its Video.Time from its own start, and is drawn in a still of its shot", () =>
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
      // Part of its shot, it's in the shot's still, half a second in: two frames into the overlay.
      const still = yield* Film.still(prepared, B, { at: "0.5 seconds" })
      expect(texts(still.root)).toEqual(["B", "frame 2"])
      expect(prepared.layout?.timing.overlays.map(({ key, shot }) => [key, shot])).toEqual([["Clock", "B"]])
    }).pipe(Effect.provide(services)),
  )

  it.effect("fades with the shot it's part of, and stays whole over the film", () =>
    Effect.gen(function* () {
      const prepared = yield* prepare(
        Effect.gen(function* () {
          yield* Film.overlay(Logo)
          yield* Film.shot(A, Effect.andThen(Film.overlay(Name, { props: { name: "Ada" } }), Effect.sleep("1 second")))
          yield* Film.shot(
            B,
            Effect.andThen(Film.overlay(Name, { props: { name: "Grace" } }), Effect.sleep("1 second")),
            { transition: Transition.fade("0.6 seconds") },
          )
        }),
      )
      // Across the fade, from frame 7 to 12, each name is drawn with its shot, as long as its shot is,
      // at its shot's opacity; the logo is over them both, whole.
      for (const frame of [7, 9, 10, 12]) {
        const drawn = opacities(yield* at(prepared, frame))
        const of = (text: string) => drawn.find(([seen]) => seen === text)?.[1]
        expect([of("Ada"), of("Grace"), of("LOGO")]).toEqual([of("A"), of("B"), 1])
      }
      expect(texts(yield* at(prepared, 5))).toEqual(["A", "Ada", "LOGO"])
      expect(texts(yield* at(prepared, 15))).toEqual(["B", "Grace", "LOGO"])
    }).pipe(Effect.provide(services)),
  )

  it.effect("keeps one no frame shows off its shot's transitions", () =>
    Effect.gen(function* () {
      const prepared = yield* prepare(
        Effect.gen(function* () {
          yield* Film.shot(A, Effect.sleep("1 second"))
          yield* Film.shot(
            B,
            Effect.gen(function* () {
              // Taken off as it starts, and within a frame: on at the shot's start, but on no frame.
              const none = yield* Film.overlay(Name, { props: { name: "None" }, key: "none" })
              yield* none.stop
              const brief = yield* Film.overlay(Name, { props: { name: "Brief" }, key: "brief" })
              yield* Effect.sleep("0.05 seconds")
              yield* brief.stop
              yield* Effect.sleep("0.95 seconds")
            }),
            { transition: Transition.fade("0.6 seconds") },
          )
        }),
      )
      for (const frame of [7, 9, 10, 12, 15]) {
        expect(texts(yield* at(prepared, frame)).filter((text) => text === "None" || text === "Brief")).toEqual([])
      }
    }).pipe(Effect.provide(services)),
  )

  it.effect("takes one name per shot, and puts a logo back on after a full-screen shot", () =>
    Effect.gen(function* () {
      const prepared = yield* prepare(
        Effect.gen(function* () {
          const logo = yield* Film.overlay(Logo)
          for (const name of ["Ada", "Grace"]) {
            yield* Film.shot(A, Effect.andThen(Film.overlay(Name, { props: { name } }), Effect.sleep("1 second")), {
              key: name,
            })
          }
          yield* logo.stop
          yield* Film.shot(B, Effect.sleep("1 second"), { key: "Full" })
          yield* Film.overlay(Logo)
          yield* Film.shot(A, Effect.sleep("1 second"), { key: "After" })
        }),
      )
      const overlays = prepared.layout?.timing.overlays ?? []
      expect(overlays.map(({ key, start, end, shot }) => [key, seconds(start), seconds(end), shot])).toEqual([
        ["LOGO", 0, 2, undefined],
        ["Name", 0, 1, "Ada"],
        ["Name", 1, 2, "Grace"],
        ["LOGO", 3, 4, undefined],
      ])
      expect(texts(yield* at(prepared, 15))).toEqual(["A", "Grace", "LOGO"])
      expect(texts(yield* at(prepared, 25))).toEqual(["B"])
      expect(texts(yield* at(prepared, 35))).toEqual(["A", "LOGO"])
    }).pipe(Effect.provide(services)),
  )

  it.effect("ends with the film, and warns of one no frame shows", () =>
    Effect.gen(function* () {
      const prepared = yield* prepare(
        Effect.gen(function* () {
          yield* Film.overlay(Logo)
          yield* Film.shot(
            A,
            Effect.gen(function* () {
              // Taken off as it starts, and within a frame.
              yield* Effect.scoped(Film.overlay(Name, { props: { name: "Gone" }, key: "scoped" }))
              const brief = yield* Film.overlay(Name, { props: { name: "Brief" }, key: "brief" })
              yield* Effect.sleep("0.05 seconds")
              yield* brief.stop
              yield* Effect.sleep("0.95 seconds")
            }),
          )
          // Past the last shot: the film has ended.
          yield* Effect.sleep("1 second")
          yield* Film.overlay(Clock)
          yield* Effect.sleep("1 second")
        }),
      )
      const overlays = prepared.layout?.timing.overlays ?? []
      expect(overlays.map(({ key, start, end }) => [key, seconds(start), seconds(end)])).toEqual([
        ["LOGO", 0, 1],
        ["scoped", 0, 0],
        ["brief", 0, 0.05],
        ["Clock", 2, 2],
      ])
      const never = (key: string, at: string) =>
        `The overlay "${key}", started at ${at}, is on no frame of the film: it starts past the film's end, or it's taken off before the next frame, as one in an Effect.scoped of its own is. Start it sooner, or keep it on longer`
      const messages = prepared.warnings.map(({ message }) => message)
      expect(messages).toEqual(
        expect.arrayContaining([never("scoped", "0 s"), never("brief", "0 s"), never("Clock", "2 s")]),
      )
      expect(texts(yield* at(prepared, 0))).toEqual(["A", "LOGO"])
      // A film that ends between two frames: on at its end, it's on its last frame, as the last shot is.
      const between = yield* prepare(
        Effect.gen(function* () {
          yield* Film.overlay(Logo)
          yield* Film.shot(A, Effect.sleep("1.05 seconds"))
          // Started as the film ends: on no frame, its last one included.
          yield* Film.overlay(Clock)
        }),
      )
      expect(between.video.durationInFrames).toBe(11)
      expect(texts(yield* at(between, 10))).toEqual(["A", "LOGO"])
    }).pipe(Effect.provide(services)),
  )

  it.effect("takes no props for a view whose props are all optional", () =>
    Effect.gen(function* () {
      const Tag = Video.view({
        name: "Tag",
        props: Schema.Struct({ text: Schema.optionalKey(Schema.String) }),
        view: (h) => {
          const { text } = h.props
          return h.label.geometry({ at: { x: 0, y: 0 }, anchor: { y: "baseline" } }).children(text ?? "tag")
        },
      })
      const prepared = yield* prepare(Effect.andThen(Film.overlay(Tag), Film.shot(A, Effect.sleep("1 second"))))
      expect(texts(yield* at(prepared, 0))).toEqual(["A", "tag"])
      const options: Film.OverlayOptions<{ readonly name: string }> = { key: "named", props: { name: "Ada" } }
      expect(options.props.name).toBe("Ada")
    }).pipe(Effect.provide(services)),
  )

  it.effect("refuses props that don't encode, where they're given", () =>
    Effect.gen(function* () {
      const Count = Video.view({
        name: "Count",
        props: Schema.Struct({ count: Schema.Finite }),
        view: (h) => {
          const { count } = h.props
          return h.label.geometry({ at: { x: 0, y: 0 }, anchor: { y: "baseline" } }).children(String(count))
        },
      })
      const error = yield* Effect.flip(
        Film.layout(
          Film.shot(A, Effect.andThen(Film.overlay(Count, { props: { count: Number.NaN } }), Effect.sleep("1 second"))),
        ),
      )
      expect(error.reason).toMatchObject({ _tag: "InvalidValueError", what: "overlay", shot: "A" })
      // Props given are its Schema's to judge, `null` too, which only a cast reaches: none is a default.
      const Tag = Video.view({
        name: "Tag",
        props: Schema.Struct({ text: Schema.optionalKey(Schema.String) }),
        view: (h) => h.group(),
      })
      const nulled = yield* Effect.flip(
        // @ts-expect-error props are an object of the view's props
        Film.layout(Film.shot(A, Effect.andThen(Film.overlay(Tag, { props: null }), Effect.sleep("1 second")))),
      )
      expect(nulled.reason).toMatchObject({ _tag: "InvalidValueError", what: "overlay", shot: "A" })
    }),
  )
})
