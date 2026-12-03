import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { assets } from "../examples/hello-video/settings.ts"
import { Audio, Composition, Film, Sound, Video } from "corte"

const effects = {
  whoosh: Sound.whoosh(),
  impact: Sound.impact,
  click: Sound.click,
  clack: Sound.clack,
  snip: Sound.snip,
  shing: Sound.shing,
  zap: Sound.zap,
  powerDown: Sound.powerDown,
  chop: Sound.chop,
  kaching: Sound.kaching,
  chime: Sound.chime(),
  sweep: Sound.sweep(),
  riser: Sound.riser(),
  pop: Sound.pop,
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
const mixOf = Effect.fnUntraced(function* (sounds: ReadonlyArray<Sound.Sound>) {
  const film = Film.composition({
    video: { width: 16, height: 16, fps: 10 },
    assets,
    timeline: () =>
      Film.shot(
        Black,
        Effect.gen(function* () {
          for (const sound of sounds) yield* Sound.play(sound)
          yield* Effect.sleep("3 seconds")
        }),
      ),
  })
  const prepared = yield* Composition.prepare(film, undefined)
  const clips = (yield* prepared.audio)?.clips ?? []
  return new Map(
    clips.flatMap((clip) =>
      clip.source.kind === "wav" ? [[clip.source.name ?? "", { bytes: clip.source.bytes, role: clip.role }]] : [],
    ),
  )
})

it.effect("synthesizes every effect as an audible WAV, the same every time", () =>
  Effect.gen(function* () {
    const sounds = Object.values(effects)
    const first = yield* mixOf(sounds)
    const second = yield* mixOf(sounds)
    for (const sound of sounds) {
      const wav = first.get(sound.name)?.bytes ?? new Uint8Array()
      expect(Audio.audioSeconds(wav), sound.name).toBeGreaterThan(0.05)
      expect(peak(wav), sound.name).toBeGreaterThan(0.05)
      expect(second.get(sound.name)?.bytes, sound.name).toEqual(wav)
    }
    const long = Sound.whoosh({ length: "1 second" })
    const tone = Sound.synth("tone", {
      length: "0.5 seconds",
      render: (age) => 0.5 * Math.sin(2 * Math.PI * 440 * age),
    })
    const made = yield* mixOf([long, tone])
    expect(Audio.audioSeconds(made.get(long.name)?.bytes ?? new Uint8Array())).toBeCloseTo(1, 3)
    expect(Audio.audioSeconds(made.get("tone")?.bytes ?? new Uint8Array())).toBeCloseTo(0.5, 3)
  }).pipe(Effect.provide(BunServices.layer)),
)

it("writes samples made in TypeScript as a WAV, in mono or stereo, as long as its longest channel", () => {
  const left = Float32Array.from({ length: 4800 }, (_, index) => (index === 1 ? 0.5 : 0))
  const right = Float32Array.from({ length: 2400 }, (_, index) => (index === 1 ? -2 : 0))
  const stereo = Audio.wav({ channels: [left, right] })
  const view = new DataView(stereo.buffer, stereo.byteOffset)
  expect(view.getUint16(22, true)).toBe(2)
  expect(view.getUint32(24, true)).toBe(48_000)
  expect(Audio.audioSeconds(stereo)).toBeCloseTo(0.1)
  // The second sample: left, then right, interleaved; past -1 is clipped.
  expect(view.getInt16(44 + 4, true)).toBe(Math.round(0.5 * 32_767))
  expect(view.getInt16(44 + 6, true)).toBe(-32_767)
  const mono = Audio.wav({ channels: [left], sampleRate: 24_000 })
  expect(new DataView(mono.buffer).getUint16(22, true)).toBe(1)
  expect(Audio.audioSeconds(mono)).toBeCloseTo(0.2)
})

it.effect("puts each role on its bus: music and ambience duck under the voices, effects don't", () =>
  Effect.gen(function* () {
    const silence = (name: string, role: "music" | "ambience") =>
      Sound.fromSamples(name, { sampleRate: 48_000, channels: [new Float32Array(480).fill(0.1)], role })
    const mix = yield* mixOf([silence("score", "music"), silence("rain", "ambience"), Sound.impact])
    expect(mix.get("score")?.role).toBe("music")
    expect(mix.get("rain")?.role).toBe("music")
    expect(mix.get(Sound.impact.name)?.role).toBeUndefined()
  }).pipe(Effect.provide(BunServices.layer)),
)
