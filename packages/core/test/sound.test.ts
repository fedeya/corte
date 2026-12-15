import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Film, Sound, Speech, Video } from "corte-video"
import { Foley } from "corte-video/kit"
import { clipsOf } from "../../../tests/fixtures/mix.ts"
import { wavSeconds } from "../../../tests/fixtures/wav.ts"
import { services } from "../../../tests/support.ts"

const effects = {
  whoosh: Foley.whoosh(),
  impact: Foley.impact(),
  click: Foley.click(),
  clack: Foley.clack(),
  snip: Foley.snip(),
  shing: Foley.shing(),
  zap: Foley.zap(),
  powerDown: Foley.powerDown(),
  chop: Foley.chop(),
  kaching: Foley.kaching(),
  chime: Foley.chime(),
  sweep: Foley.sweep(),
  riser: Foley.riser(),
  pop: Foley.pop(),
}

const peak = (wav: Uint8Array) => {
  const view = new DataView(wav.buffer, wav.byteOffset + 44, wav.byteLength - 44)
  let loudest = 0
  for (let at = 0; at + 2 <= view.byteLength; at += 2) {
    loudest = Math.max(loudest, Math.abs(view.getInt16(at, true)) / 32_768)
  }
  return loudest
}

const Black = Video.view({ name: "Black", view: (h) => h.group() })

// The WAV of every clip a film plays, by the name of its sound, each sound played on the film's start.
const prepare = Effect.fnUntraced(function* (sounds: ReadonlyArray<Sound.Sound>) {
  const film = Film.make({
    video: { width: 16, height: 16, fps: 10 },
    defaultFont,
    timeline: () =>
      Film.shot(
        Black,
        Effect.gen(function* () {
          for (const sound of sounds) yield* Sound.play(sound)
          yield* Effect.sleep("3 seconds")
        }),
      ),
  })
  return yield* Film.prepare(film, undefined)
})

const mixOf = Effect.fnUntraced(function* (sounds: ReadonlyArray<Sound.Sound>) {
  const prepared = yield* prepare(sounds)
  return new Map(clipsOf(prepared).map((clip) => [clip.name, { bytes: clip.wav, role: clip.role }]))
})

it.effect("synthesizes every effect as an audible WAV, the same every time", () =>
  Effect.gen(function* () {
    const sounds = Object.values(effects)
    const first = yield* mixOf(sounds)
    const second = yield* mixOf(sounds)
    for (const sound of sounds) {
      const wav = first.get(sound.name)?.bytes ?? new Uint8Array()
      expect(wavSeconds(wav), sound.name).toBeGreaterThan(0.05)
      expect(peak(wav), sound.name).toBeGreaterThan(0.05)
      expect(second.get(sound.name)?.bytes, sound.name).toEqual(wav)
    }
    const long = Foley.whoosh({ length: "1 second" })
    const tone = Sound.synth("tone", {
      length: "0.5 seconds",
      render: (age) => 0.5 * Math.sin(2 * Math.PI * 440 * age),
    })
    const made = yield* mixOf([long, tone])
    expect(wavSeconds(made.get(long.name)?.bytes ?? new Uint8Array())).toBeCloseTo(1, 3)
    expect(wavSeconds(made.get("tone")?.bytes ?? new Uint8Array())).toBeCloseTo(0.5, 3)
  }).pipe(Effect.provide(services)),
)

it("writes a take made in TypeScript as a WAV, in mono or stereo, as long as its longest channel", () => {
  const left = Float32Array.from({ length: 4800 }, (_, index) => (index === 1 ? 0.5 : 0))
  const right = Float32Array.from({ length: 2400 }, (_, index) => (index === 1 ? -2 : 0))
  const stereo = Speech.wav({ sampleRate: 48_000, channels: [left, right] })
  const view = new DataView(stereo.buffer, stereo.byteOffset)
  expect(view.getUint16(22, true)).toBe(2)
  expect(view.getUint32(24, true)).toBe(48_000)
  expect(wavSeconds(stereo)).toBeCloseTo(0.1)
  // The second sample: left, then right, interleaved; past -1 is clipped.
  expect(view.getInt16(44 + 4, true)).toBe(Math.round(0.5 * 32_767))
  expect(view.getInt16(44 + 6, true)).toBe(-32_767)
  const mono = Speech.wav({ sampleRate: 24_000, channels: [left] })
  expect(new DataView(mono.buffer).getUint16(22, true)).toBe(1)
  expect(wavSeconds(mono)).toBeCloseTo(0.2)
})

it.effect("keeps each sound's role in the mix: effects unless it says", () =>
  Effect.gen(function* () {
    const silence = (name: string, role: "music" | "ambience") =>
      Sound.fromSamples(name, { sampleRate: 48_000, channels: [new Float32Array(480).fill(0.1)], role })
    const mix = yield* mixOf([silence("score", "music"), silence("rain", "ambience"), Foley.impact()])
    expect(mix.get("score")?.role).toBe("music")
    expect(mix.get("rain")?.role).toBe("ambience")
    expect(mix.get(Foley.impact().name)?.role).toBe("effects")
  }).pipe(Effect.provide(services)),
)

it.effect("generates stereo once on demand, sharing it across placements and named arguments", () =>
  Effect.gen(function* () {
    let fills = 0
    const note = Sound.make("duet", { args: { hz: Schema.Finite } }, ({ hz }) => ({
      length: "1 second",
      sampleRate: 24_000,
      channels: 2,
      points: { accent: "0.5 seconds" },
      render: ([left, right], rate) => {
        fills++
        expect(left.length).toBe(rate)
        left.fill(hz / 880)
        right.fill(-hz / 880)
      },
    }))
    const a = note({ hz: 440 })
    expect(note({ hz: 440 })).toBe(a)
    expect(a.points.has("accent")).toBe(true)
    expect(fills).toBe(0)
    const mix = yield* mixOf([a, a])
    expect(fills).toBe(1)
    expect(mix.has(a.name)).toBe(true)
    if (a.source._tag !== "Samples") return yield* Effect.die("Expected stereo samples")
    expect(a.source.channels.map((c) => c[0])).toEqual([0.5, -0.5])
    expect(fills).toBe(1)
  }).pipe(Effect.provide(services)),
)

it.effect("drawing a frame leaves a generated score untouched until its samples are needed", () =>
  Effect.gen(function* () {
    let fills = 0
    const options = {
      length: "1 second",
      channels: 1,
      render: ([mono]: readonly [Float32Array]) => {
        fills++
        mono.fill(0.25)
        return undefined
      },
    } as const
    const prepared = yield* prepare([Sound.generate("score", options)])
    yield* prepared.sceneAt(Film.FrameIndex.make(0))
    expect(fills).toBe(0)
    expect(clipsOf(prepared)).toHaveLength(1)
    expect(fills).toBe(1)
    const error = yield* Effect.flip(prepare([Sound.generate("invalid", { ...options, sampleRate: 0 })]))
    expect(error.message).toContain("sample rate")
    expect(fills).toBe(1)
  }).pipe(Effect.provide(services)),
)
