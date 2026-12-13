import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Schema } from "effect"
import { Film, Footage, Mix, Moment, Sound, Video } from "corte-video"
import * as NativeAudio from "../src/internal/native-audio.ts"
import { soundtrack } from "../src/internal/film-sound.ts"
import type { Clip } from "../src/render/soundtrack.ts"
import { services } from "../../../tests/support.ts"

// A nest is mixed only where its placements play it, and what rings into that: the clips a film
// gets from it are the same, sample for sample, as those it gets from the nest mixed whole.

const video = { width: 20, height: 20, fps: 10 }
const Black = Video.view({ name: "Black", view: (h) => h.group() })

const Show = Video.view({
  name: "Show",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const { clip } = h.props
    return h.video.clip(clip, h.reads.time).geometry({ width: 20, height: 20 })
  },
})

const tone = (name: string, frequency: number, seconds: number, role: "music" | "effects" | "ambience" = "effects") =>
  Sound.synth(name, {
    length: `${seconds} seconds`,
    role,
    render: (t) => 0.2 * Math.sin(2 * Math.PI * frequency * t) * (1 + 0.5 * Math.sin(2 * Math.PI * 0.7 * t)),
  })

// Twelve seconds of a 44.1 kHz recording, two channels apart.
const recording = () => {
  const rate = 44_100
  const length = 12 * rate
  const left = Float32Array.from({ length }, (_, index) => 0.2 * Math.sin((2 * Math.PI * 220 * index) / rate))
  const right = Float32Array.from({ length }, (_, index) => 0.15 * Math.sin((2 * Math.PI * 331 * index) / rate))
  return Sound.fromSamples("bed", { sampleRate: rate, channels: [left, right], role: "music" })
}

/** A film that plays a twelve-second nest of everything a nest's mix does, at once as each of `plays` says. */
const filmOf = (plays: ReadonlyArray<Footage.NestPlayOptions>) =>
  Film.prepare(
    Film.make({
      video,
      timeline: () =>
        Effect.gen(function* () {
          const inner = yield* Film.nest(
            "inner",
            Film.shot(Black, Effect.andThen(Sound.play(tone("hum", 523, 3)), Effect.sleep("3 seconds"))),
            { size: { width: 20, height: 20 } },
          )
          const Bus = Mix.group("Bus", { role: "music", gain: 0.8, pan: -0.3 })
          const tick = tone("tick", 880, 0.2)
          const Room = Mix.group("Room", { role: "ambience", filters: [Mix.reverb({ tail: "500 millis", wet: 0.3 })] })
          const long = yield* Film.nest(
            "long",
            Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Sound.play(recording(), { through: Bus, fadeIn: "1 second" })
                yield* Effect.sleep("1 second")
                yield* Sound.play(tick)
                yield* Effect.sleep("1 second")
                yield* Sound.play(tone("pad", 330, 8), { filters: [Mix.lowpass(2000)], gain: 0.5 })
                yield* Effect.sleep("1 second")
                yield* Footage.play(inner, { rate: 1.5 })
                yield* Effect.sleep("1 second").pipe(
                  Mix.insert("master", [Mix.echo({ delay: "250 millis", decay: 0.5 })]),
                )
                yield* Sound.play(tick)
                yield* Effect.sleep("1 second")
                yield* Sound.play(tone("air", 1200, 2, "ambience"), { through: Room })
                yield* Effect.sleep("1 second").pipe(Mix.insert("music", [Mix.highpass(500)]))
                yield* Effect.sleep("3 seconds")
                yield* Sound.play(tick)
                yield* Effect.sleep("3 seconds")
              }),
            ),
            { size: { width: 20, height: 20 } },
          )
          yield* Film.shot(
            Show,
            Effect.gen(function* () {
              const [clip, ...others] = yield* Effect.forEach(plays, (played) => Footage.play(long, played))
              if (clip === undefined) return yield* Effect.die("nothing played")
              yield* Film.until(others.reduce((latest, other) => Moment.max(latest, other.end), clip.end))
              return { clip }
            }),
          )
        }),
    }),
    undefined,
  ).pipe(Effect.provide(services))

const nestClips = (clips: ReadonlyArray<Clip>) => clips.filter((clip) => clip.source?.nest !== undefined)

describe("a nest played in part", () => {
  it.effect("mixes a shared nest once across different parents", () =>
    Effect.gen(function* () {
      let samples = 0
      const tone = Sound.synth("note", {
        length: "0.1 seconds",
        render: () => {
          samples++
          return 0.2
        },
      })
      const size = { width: 20, height: 20 }
      const play = (nest: Film.Nest<unknown>) => Footage.play(nest).pipe(Effect.flatMap((clip) => Film.until(clip.end)))
      const film = Film.make({
        video,
        timeline: () =>
          Effect.gen(function* () {
            const shared = yield* Film.nest(
              "shared",
              Film.shot(Black, Sound.play(tone).pipe(Effect.flatMap((clip) => Film.until(clip.end)))),
              { size },
            )
            const left = yield* Film.nest("left", Film.shot(Black, play(shared)), { size })
            const right = yield* Film.nest("right", Film.shot(Black, play(shared)), { size })
            yield* Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Footage.play(left)
                yield* play(right)
              }),
            )
          }),
      })
      const prepared = yield* Film.prepare(film, undefined)
      const layout = prepared.layout
      samples = 0
      expect(nestClips(soundtrack(layout, prepared.video.fps).clips).map(({ name }) => name)).toEqual(["left", "right"])
      expect(samples).toBe(4800)
    }).pipe(Effect.provide(services)),
  )

  it.effect("gives the film the same samples as the nest mixed whole", () =>
    Effect.gen(function* () {
      // Through its echo and the inner nest, a second at the recording's fade, and half a second at
      // twice the speed past the reverb's group.
      const prepared = yield* filmOf([
        { from: "4 seconds", to: "5 seconds" },
        { from: "500 millis", to: "1500 millis" },
        { from: "6800 millis", to: "7300 millis", rate: 2 },
      ])
      const layout = prepared.layout
      const fps = prepared.video.fps
      const native = yield* NativeAudio.audio.pipe(Effect.provide(services))
      const convolve = native?.convolve
      if (convolve === undefined) return yield* Effect.die("Missing native convolution")
      let calls = 0
      const inPart = nestClips(
        soundtrack(layout, fps, (input, response) => {
          calls++
          return convolve(input, response)
        }).clips,
      )
      expect(calls).toBeGreaterThan(0)
      // The same film once more, after a placement of the nest whole has had it mixed whole.
      const end = layout.nests.get("long")?.timing.end ?? Moment.zero
      const whole = { nest: "long", start: Moment.zero, end, from: Duration.zero, gain: 1, filters: [] }
      soundtrack({ ...layout, timing: { ...layout.timing, end, nests: [whole] } }, fps)
      const fromWhole = nestClips(soundtrack(layout, fps).clips)
      expect(inPart.length).toBeGreaterThan(0)
      expect(inPart.map(({ role, source }) => [role, source?.nest])).toEqual(
        fromWhole.map(({ role, source }) => [role, source?.nest]),
      )
      for (const [index, clip] of inPart.entries()) {
        const other = fromWhole[index]
        expect(clip.startFrame).toBe(other?.startFrame)
        for (const [channel, samples] of clip.channels.entries()) {
          const same = other?.channels[channel]
          expect(samples.length).toBe(same?.length)
          let differing = 0
          for (let at = 0; at < samples.length; at++) if (samples[at] !== same?.[at]) differing++
          expect(differing).toBe(0)
        }
      }
    }),
  )
})
