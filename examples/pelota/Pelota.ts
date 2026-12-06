import { Effect, Option, Schema } from "effect"
import { Composition, Cut, Film, Mix, Moment, Sound, Speech, Tempo, Video } from "corte"
import { assets } from "../hello-video/settings.ts"

// A ball drops on the beat: a film made from its timeline. The title pulses with the tempo, a
// narrator introduces the ball, it falls and lands with a thud on its hit and says so, and a pad
// loops under all of it.
//
//   bunx corte strip examples/pelota/Pelota.ts --frames 0,30,60,75,90,105 --output out/pelota.png
//   bunx corte render examples/pelota/Pelota.ts --output out/pelota.mp4

const width = 1280
const height = 720
/** How tall the floor the ball lands on is. */
const floor = 120

// ---------------------------------------------------------------------------
// Sounds, made in TypeScript.
// ---------------------------------------------------------------------------

const note = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

/** A soft pad on A minor, a bar long at 96 bpm, swelling in and out so it loops without a seam. */
const pad = Sound.synth("pad", {
  length: "2.5 seconds",
  role: "music",
  render: (age) =>
    0.12 *
    Math.sin((Math.PI * age) / 2.5) ** 2 *
    [57, 60, 64].reduce((sum, midi) => sum + Math.sin(2 * Math.PI * note(midi) * age), 0),
})

/** A kick: a falling sine, struck at its start. */
const kick = Sound.synth("kick", {
  length: "0.3 seconds",
  render: (age) =>
    0.9 * Math.sin(2 * Math.PI * (50 * age + (120 * (1 - Math.exp(-age * 30))) / 30)) * Math.exp(-age * 14),
})

/** A thud whose hit, 15 ms in, is what lines up with the ball landing. */
const thud = Sound.synth("thud", {
  length: "0.5 seconds",
  points: { hit: "15 millis" },
  render: (age, noise) =>
    age < 0.015 ? 0 : (Math.sin(2 * Math.PI * 70 * (age - 0.015)) + 0.3 * noise()) * Math.exp(-(age - 0.015) * 11),
})

// ---------------------------------------------------------------------------
// Voices: roles, cast below.
// ---------------------------------------------------------------------------

class Narrator extends Speech.Voice<Narrator>()("pelota/Narrator") {}
class Ball extends Speech.Voice<Ball>()("pelota/Ball", { speaker: "BALL" }) {}

// ---------------------------------------------------------------------------
// Views.
// ---------------------------------------------------------------------------

const Title = Video.view({
  name: "Title",
  props: Schema.Struct({ text: Schema.String }),
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h, { text }) => {
    // A swell on every beat that dies away before the next, stronger on the downbeat.
    const swell = Option.match(Cut.beat(h.reads.cut, h.reads.time.at), {
      onNone: () => 0,
      onSome: ({ beat, phase }) => (beat === 0 ? 1 : 0.5) * (1 - phase) ** 4,
    })
    return h.group.style({ fill: "#101018" }).children(
      h.label
        .geometry({ align: "center" })
        .style({ fontSize: 96 + 24 * swell, fill: "#F4F1EA" })
        .children(text),
    )
  },
})

const Falling = Video.view({
  name: "Falling",
  props: Schema.Struct({ drop: Moment.Moment, land: Moment.Moment }),
  reads: { time: Video.Time },
  view: (h, { drop, land }) => {
    const { at } = h.reads.time
    const fall = Moment.progress(at, { from: drop, to: land })
    // After it lands, a squash that springs back over a fifth of a second.
    const after = Moment.progress(at, { from: land, to: Moment.add(land, "200 millis") })
    const squash = Moment.isGreaterThanOrEqualTo(at, land) ? Math.sin(Math.PI * after) * 0.35 : 0
    const radius = 60
    // The sky over the floor; the ball falls from a quarter of the way down the sky to its bottom,
    // where it sits on the floor, squashed flat against it, at any size of frame.
    return h.group
      .column()
      .style({ fill: "#101018" })
      .children(
        h.group
          .geometry({ width: "fill", height: "fill" })
          .children(
            h.ellipse
              .geometry({
                at: { x: "50%", y: `${25 + 75 * fall * fall}%` },
                anchor: { x: "center", y: "end" },
                width: 2 * radius * (1 + squash),
                height: 2 * radius * (1 - squash),
              })
              .style({ fill: "#E8543A" }),
          ),
        h.rect.geometry({ width: "fill", height: floor }).style({ fill: "#2A2A38" }),
      )
  },
})

// ---------------------------------------------------------------------------
// The timeline.
// ---------------------------------------------------------------------------

const timeline = Effect.gen(function* () {
  // Under every shot: started outside them, it plays until the film ends.
  yield* Sound.loop(pad, { gain: 0.6 })
  yield* Film.shot(
    Title,
    Effect.gen(function* () {
      // A kick on every beat for two bars; it stops with the shot.
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(Sound.play(kick, { gain: 0.8 }), Tempo.next("beat"))))
      // Said over the kicks, which go on, quieter while it's said; the shot then ends on the second
      // bar line after it.
      const line = yield* Narrator.say("A ball, on the beat.", { wait: false, gain: 2 })
      yield* Mix.fade("effects", { to: 0.4, over: "0.2 seconds" })
      yield* Film.until(line.end)
      yield* Mix.fade("effects", { to: 1, over: "0.3 seconds" })
      yield* Tempo.next("bar")
      yield* Tempo.next("bar")
      return { text: "Una pelota" }
    }),
  )
  yield* Film.shot(
    Falling,
    Effect.gen(function* () {
      yield* Effect.sleep("0.4 seconds")
      const drop = yield* Film.now
      yield* Effect.sleep("0.7 seconds")
      const land = yield* Film.now
      yield* Sound.play(thud, { sync: "hit" })
      yield* Effect.sleep("0.3 seconds")
      // The shot waits for the line, however long its take turns out.
      yield* Ball.say("¡Llegué!", { caption: "Made it!", gain: 1.8 })
      yield* Effect.sleep("0.8 seconds")
      return { drop, land }
    }),
    { enter: { kind: "fade", over: "0.5 seconds" } },
  )
})

export default Film.composition({ video: { width, height, fps: 30 }, assets, timeline: () => timeline }).pipe(
  Composition.provide([
    Tempo.layer({ bpm: 96 }),
    Narrator.toLayer(Speech.model("kokoro", { voice: "af_heart" })),
    Ball.toLayer(Speech.model("supertonic-3", { voice: "M1", language: "es" })),
  ]),
  Composition.entry,
)
