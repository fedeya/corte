import { expect, it } from "@effect/vitest"
import { Duration, Effect } from "effect"
import { assets } from "../../../examples/hello-video/settings.ts"
import { Captions, Composition, Film, Moment, Speech, Video } from "corte-video"
import type { Scene } from "corte-video"
import { services } from "../../../tests/support.ts"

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
    const film = Film.composition({
      video: { width: 32, height: 16, fps: 10 },
      assets,
      captions: { linger: "0.3 seconds" },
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
    }).pipe(Composition.provide(voice))
    const { captions: cues } = yield* Composition.prepare(film, undefined)
    expect(cues).toEqual([
      { text: "First", startFrame: 0, endFrame: 6 },
      { text: "Cut short", startFrame: 6, endFrame: 14 },
      { text: "Second", startFrame: 20, endFrame: 41 },
    ])
    expect(Captions.at(cues, 8)).toEqual({ text: "Cut short", age: 2, remaining: 6 })
    expect(Captions.at(cues, 15)).toBeUndefined()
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
    for (const linger of [-1000, "Infinity"] as const) {
      const film = Film.composition({
        video: { width: 32, height: 16, fps: 10 },
        assets,
        captions: { linger },
        timeline: () => Film.shot(Black, Voice.say("First")),
      }).pipe(Composition.provide(voice))
      const error = yield* Effect.flip(Composition.prepare(film, undefined))
      expect(error).toMatchObject({ _tag: "LayoutError", reason: { _tag: "InvalidValueError", what: "caption" } })
    }
  }).pipe(Effect.provide(services)),
)

it("names the speaker in WebVTT voice tags and before SubRip lines", () => {
  const list = [
    { text: "Cut! <now> & again", startFrame: 0, endFrame: 30, speaker: "DIRECTOR" },
    { text: "Fine.", startFrame: 30, endFrame: 45 },
  ]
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
    const drawn = Effect.fnUntraced(function* (draw: ReturnType<typeof Captions.box>) {
      const film = Film.composition({
        video: { width: 108, height: 192, fps: 10 },
        assets,
        captions: { draw },
        timeline: () => Film.shot(Black, Narrator.say("Three hearts")),
      }).pipe(Composition.provide(Narrator.toLayer(speak)))
      const prepared = yield* Composition.prepare(film)
      const scene = yield* prepared.sceneAt(Composition.FrameIndex.make(1))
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
    expect(yield* drawn(Captions.box({ fontSize: 8, bottom: 72, x: 50, maxWidth: 74, speaker: false }))).toMatchObject([
      { text: "Three hearts", x: 50, maxWidth: 74 },
    ])
    // Off the middle without a width, it wraps narrower, so its box stays in the frame.
    expect(yield* drawn(Captions.box({ fontSize: 8, x: 30 }))).toMatchObject([{ x: 30, maxWidth: 52 }])
  }).pipe(Effect.provide(services)),
)
