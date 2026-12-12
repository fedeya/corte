import { expect, it } from "@effect/vitest"
import { Duration, Effect, Schema } from "effect"
import { assets } from "../../../examples/hello-video/settings.ts"
import { Captions, Film, Moment, Speech, Transition, Video } from "corte-video"
import type { Scene } from "corte-video"
import { Mono, services, skiaOver } from "../../../tests/support.ts"

const Black = Video.view({ name: "Black", view: (h) => h.group() })

/** A voice that says "Second" in 1.728 seconds, and anything else in half of one. */
class Voice extends Speech.Voice<Voice>()("captions/Voice") {}
const speak = {
  speak: (lines: ReadonlyArray<Speech.Voice.Line>) =>
    Effect.succeed(
      lines.map(({ text }) =>
        Speech.wav({
          sampleRate: 48_000,
          channels: [new Float32Array(Math.round(48_000 * (text === "Second" ? 1.728 : 0.5)))],
        }),
      ),
    ),
}
const voice = Voice.toLayer(speak)

/** Waits until `seconds` into the film. */
const at = (seconds: number) => Film.until(Moment.makeUnsafe(Duration.seconds(seconds)))

it.effect("times a film's captions from its lines, lingers, and never overlaps the next one", () =>
  Effect.gen(function* () {
    const Caption = Video.view({
      name: "Caption",
      props: Captions.Cue,
      reads: { time: Video.Time },
      view: (h) => h.label.children(`${h.props.text} ${Video.frame(h.reads.time)}/${h.reads.time.remaining}`),
    })
    const film = Film.make({
      video: { width: 32, height: 16, fps: 10 },
      fonts: assets.fonts,
      captions: { view: Caption, linger: "0.3 seconds" },
      timeline: () =>
        Film.shot(
          Black,
          Effect.gen(function* () {
            yield* Voice.say("First")
            yield* at(0.6)
            yield* Voice.say("Cut short")
            yield* at(2)
            yield* Voice.say("Second")
            yield* at(5)
            yield* Voice.say("Unseen", { caption: false })
            yield* at(10)
          }),
        ),
    }).pipe(Film.provide(voice))
    const prepared = yield* Film.prepare(film)
    const cues = prepared.captions
    expect(cues).toEqual([
      { text: "First", startFrame: 0, endFrame: 6 },
      { text: "Cut short", startFrame: 6, endFrame: 14 },
      { text: "Second", startFrame: 20, endFrame: 41 },
    ])
    // Seek across the gap, the suppressed line and the point where the next cue cuts off linger.
    const texts = (node: Scene.Node): ReadonlyArray<string> =>
      node._tag === "Group" ? node.children.flatMap(texts) : node._tag === "Text" ? [node.text] : []
    const shown = (frame: number) =>
      Effect.map(prepared.sceneAt(Film.FrameIndex.make(frame)), ({ root }) => texts(root))
    for (const cue of cues) {
      expect(texts((yield* prepared.sceneAt(cue.startFrame)).root)).toEqual([expect.stringContaining(`${cue.text} 0/`)])
    }
    expect(yield* shown(20)).toEqual(["Second 0/2.1"])
    expect(yield* shown(14)).toEqual([])
    expect(yield* shown(50)).toEqual([])
    expect(yield* shown(6)).toEqual(["Cut short 0/0.8"])
    expect(yield* shown(5)).toEqual(["First 5/0.1"])
    expect(yield* shown(13)).toEqual(["Cut short 7/0.1"])
    expect(Captions.toSrt(cues.slice(0, 1), Moment.FrameRate.make(10))).toBe(
      "1\n00:00:00,000 --> 00:00:00,600\nFirst\n",
    )
    expect(Captions.toVtt(cues.slice(2), Moment.FrameRate.make(10))).toBe(
      "WEBVTT\n\n00:00:02.000 --> 00:00:04.100\nSecond\n",
    )
  }).pipe(Effect.provide(services)),
)

it.effect("refuses captions that linger for less than no time, or forever", () =>
  Effect.gen(function* () {
    for (const linger of [Duration.seconds(-1), Duration.infinity]) {
      const film = Film.make({
        video: { width: 32, height: 16, fps: 10 },
        fonts: assets.fonts,
        captions: { linger },
        timeline: () => Film.shot(Black, Voice.say("First")),
      }).pipe(Film.provide(voice))
      const error = yield* Effect.flip(Film.prepare(film, undefined))
      expect(error).toMatchObject({ _tag: "LayoutError", reason: { _tag: "InvalidValueError", what: "caption" } })
    }
  }).pipe(Effect.provide(services)),
)

it("names the speaker in WebVTT voice tags and before SubRip lines", () => {
  const list = Schema.decodeSync(Schema.Array(Captions.Cue))([
    { text: "Cut! <now> & again", startFrame: 0, endFrame: 30, speaker: "DIRECTOR" },
    { text: "Fine.", startFrame: 30, endFrame: 45 },
  ])
  expect(Captions.toVtt(list, Moment.FrameRate.make(30))).toBe(
    "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n<v DIRECTOR>Cut! &lt;now&gt; &amp; again\n\n00:00:01.000 --> 00:00:01.500\nFine.\n",
  )
  expect(Captions.toSrt(list, Moment.FrameRate.make(30))).toBe(
    "1\n00:00:00,000 --> 00:00:01,000\nDIRECTOR: Cut! <now> & again\n\n2\n00:00:01,000 --> 00:00:01,500\nFine.\n",
  )
})

class Narrator extends Speech.Voice<Narrator>()("captions/Narrator", { speaker: "NARRATOR" }) {}

it.effect("draws a caption where it's told, as wide as it's told, and without the speaker's name", () =>
  Effect.gen(function* () {
    const withFont = Captions.box({ font: Mono, fontSize: 8, bottom: 72, x: 50, maxWidth: 74, speaker: false })
    const drawn = Effect.fnUntraced(function* (view: ReturnType<typeof Captions.box>) {
      const film = Film.make({
        video: { width: 108, height: 192, fps: 10 },
        fonts: assets.fonts,
        captions: { view },
        timeline: () => Film.shot(Black, Narrator.say("Three hearts")),
      }).pipe(Film.provide(Narrator.toLayer(speak)))
      const prepared = yield* Film.prepare(film)
      const scene = yield* prepared.sceneAt(Film.FrameIndex.make(1))
      expect(prepared.assets.files.some(({ name }) => name === Mono.name)).toBe(view === withFont)
      // Each text, with where the box around it is pinned.
      const texts: Array<Scene.Text & { readonly x: unknown }> = []
      const visit = (node: Scene.Node, x: unknown): void => {
        if (node._tag === "Text") texts.push({ ...node, x })
        if (node._tag === "Group") {
          const at = node.at
          node.children.forEach((child) => visit(child, at !== undefined && "x" in at ? at.x : undefined))
        }
      }
      visit(scene.root, undefined)
      return texts
    })
    // Vertical: centered in the safe area, clear of the buttons down the right.
    expect(yield* drawn(withFont)).toMatchObject([{ text: "Three hearts", x: 50, maxWidth: 74, family: Mono.name }])
    // Off the middle without a width, it wraps narrower, so its box stays in the frame.
    expect(yield* drawn(Captions.box({ fontSize: 8, x: 30 }))).toMatchObject([{ x: 30, maxWidth: 52 }])
  }).pipe(Effect.provide(services)),
)

it.effect("keeps the caption above film overlays through both halves of a transition", () =>
  Effect.gen(function* () {
    const Cover = Video.view({ name: "Cover", view: (h) => h.group.style({ fill: "#0000FF" }) })
    const Caption = Video.view({
      name: "Caption",
      props: Captions.Cue,
      reads: { time: Video.Time },
      view: (h) => h.group.style({ fill: Video.frame(h.reads.time) < 2 ? "#FF0000" : "#00FF00" }),
    })
    const film = Film.make({
      video: { width: 32, height: 16, fps: 10 },
      fonts: assets.fonts,
      captions: { view: Caption, linger: "0 seconds" },
      timeline: () =>
        Effect.gen(function* () {
          yield* Film.overlay(Cover)
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              yield* at(0.3)
              yield* Voice.say("Across", { wait: false })
              yield* at(0.5)
            }),
          )
          yield* Film.shot(Black, Effect.sleep("0.5 seconds"), {
            key: "next",
            transition: Transition.fade("0.4 seconds"),
          })
        }),
    }).pipe(Film.provide(voice))
    const prepared = yield* Film.prepare(film)
    const { look } = yield* skiaOver(prepared.assets)
    const color = Effect.fnUntraced(function* (frame: number) {
      return (yield* look(yield* prepared.sceneAt(Film.FrameIndex.make(frame)))).at(16, 8)
    })
    expect(yield* color(2)).toEqual([0, 0, 255])
    expect(yield* color(4)).toEqual([255, 0, 0])
    expect(yield* color(5)).toEqual([0, 255, 0])
    expect(yield* color(8)).toEqual([0, 0, 255])
  }).pipe(Effect.provide(services)),
)

it("rejects empty, reversed and negative caption intervals", () => {
  const valid = Schema.is(Captions.Cue)
  expect(valid({ text: "Hi", startFrame: 2, endFrame: 2 })).toBe(false)
  expect(valid({ text: "Hi", startFrame: 2, endFrame: 1 })).toBe(false)
  expect(valid({ text: "Hi", startFrame: -1, endFrame: 1 })).toBe(false)
})

it.effect("rejects a misspelled view even when caption settings come from a variable", () =>
  Effect.gen(function* () {
    const video = { width: 32, height: 16, fps: 10 }
    const timeline = () => Film.shot(Black, Effect.sleep("1 second"))
    const captions = { linger: "0.2 seconds", draw: Captions.box() } as const
    // @ts-expect-error The old draw setting would silently drop all burned-in captions.
    const legacy = Film.make({ video, timeline, captions })
    const error = yield* Effect.flip(Film.prepare(legacy))
    expect(error).toMatchObject({
      _tag: "LayoutError",
      reason: { what: "caption", detail: expect.stringContaining("view") },
    })
    const typo = { linger: "0.2 seconds", views: Captions.box() } as const
    const props = Schema.Struct({ theme: Schema.String })
    // @ts-expect-error The overload with props checks the same settings.
    Film.make({ video, props, timeline, captions: typo })
  }).pipe(Effect.provide(services)),
)
