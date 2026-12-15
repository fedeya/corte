import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect } from "effect"
import { services } from "../../../tests/support.ts"
import * as NativeAudio from "@corte/audio/Native"
import { Film, Moment } from "corte-video"
import { truePeak } from "@corte/audio/Loudness"
import { type Clip, type Strips, extent, mix, mixApart } from "../src/audio/soundtrack.ts"
import { sampleRate } from "@corte/audio/Signal"
import { programme } from "../../../tests/fixtures/through-ffmpeg.ts"

// The mix itself: where clips land, how they're summed on the buses, the music ducked under the
// voices, the sum held under the ceiling, and a part of the film sliced from the whole.

const video = { width: 16, height: 16, fps: Moment.FrameRate.make(25), durationInFrames: 100 }

const ducking: Strips = {
  music: {
    inserts: [
      {
        start: 0,
        end: 4,
        filters: [
          {
            _tag: "Sidechain",
            sidechain: "dialogue",
            threshold: -22.5,
            ratio: 3,
            knee: 9,
            attack: Duration.millis(8),
            release: Duration.millis(150),
          },
        ],
      },
    ],
  },
}

const tone = (seconds: number, level: number, rate = sampleRate) =>
  Float32Array.from(
    { length: Math.round(seconds * rate) },
    (_, index) => level * Math.sin((2 * Math.PI * 440 * index) / rate),
  )

const clip = (overrides: Partial<Clip> & Pick<Clip, "channels">): Clip => ({
  sampleRate,
  name: "clip",
  startFrame: 0,
  gain: 1,
  role: "effects",
  filters: [],
  ...overrides,
})

const rms = (samples: Float32Array | undefined, from: number, to: number) => {
  let sum = 0
  for (let index = from; index < to; index++) sum += (samples?.[index] ?? 0) ** 2
  return Math.sqrt(sum / Math.max(1, to - from))
}

const hit = (name: string, level: number, startFrame = 0) => {
  const samples = Float32Array.of(level)
  return clip({ name, startFrame, channels: [samples, samples] })
}

describe("what drove the limiter", () => {
  const group = { name: "group Foley", strip: { inserts: [] } }
  const peak = (...clips: ReadonlyArray<Clip>) => mixApart({ clips, video: { ...video, durationInFrames: 20 } })

  it("ranks each playback separately even when their names match", () => {
    const play = (name: string) => peak(hit("tap", 0.6), hit(name, 0.6), hit("bell", 0.95))
    const same = play("tap")
    const distinct = play("click")
    expect(same.trigger).toEqual(distinct.trigger)
    expect(same.trigger).toMatchObject({ name: "bell", _tag: "Sound", index: 2 })
    expect(same.trigger?.level).toBeCloseTo(20 * Math.log10(0.95), 5)
  })

  it("keeps the first playback when a second joins its group later", () => {
    const kick = { ...hit("kick", 0.98, 1), group }
    const later = hit("later", 0.1, 18)
    const first = peak(kick, later)
    const both = peak(kick, { ...later, group })
    expect(both.trigger).toEqual(first.trigger)
    expect(both.trigger).toMatchObject({ name: "kick", frame: 1, startFrame: 1 })
  })

  it("never adds a group to a playback that shares its label", () => {
    const mixed = peak({ ...hit("kick", 0.6), group }, hit(group.name, 0.6), hit("bell", 0.95), {
      ...hit("later", 0.1, 18),
      group,
    })
    expect(mixed.trigger?.name).toBe("bell")
  })

  it("follows a line through voice and group faders and the master", () => {
    const voice = { name: "voice Ana", strip: { inserts: [], gain: () => 0.5 } }
    const bus = { ...group, strip: { inserts: [], gain: () => 0.5, pan: () => 1 } }
    const line = (index: number, level: number): Clip => ({
      ...hit("Ana", level, 2),
      role: "dialogue",
      voice,
      group: bus,
      source: { _tag: "Line", name: "Ana", index, startFrame: 2 },
    })
    const mixed = mixApart({
      clips: [line(0, 1), line(1, 3), hit("bell", 1.3, 2)],
      strips: { master: { inserts: [], gain: () => 0.5 } },
      video,
    })
    expect(mixed.trigger).toMatchObject({ name: "Ana", _tag: "Line", index: 1, startFrame: 2 })
    expect(mixed.trigger?.level).toBeCloseTo(20 * Math.log10(0.75), 5)
  })

  it("keeps voice and group names distinct even when they contain the separator", () => {
    const routed = (name: string, group: string, gain: number): Clip => ({
      ...hit(name, 1),
      role: "dialogue",
      voice: { name: `voice ${name}`, strip: { inserts: [], gain: () => gain } },
      group: { name: `group ${group}`, strip: { inserts: [] } },
    })
    const mixed = peak(routed("A", "B|:group C", 0.1), routed("A|:group B", "C", 1))
    expect(mixed.trigger?.name).toBe("A|:group B")
    expect(mixed.trigger?.level).toBeCloseTo(0, 5)
  })

  it("attributes a shared filter to its group only while the insert is heard", () => {
    const filters: Clip["filters"] = [{ _tag: "Width", amount: 0.5 }]
    const play = (start: number) => {
      const bus = { ...group, strip: { inserts: [{ filters, start, end: start + 0.1 }] } }
      return peak(
        { ...hit("kick", 0.7, 2), group: bus },
        { ...hit("tap", 0.6, 2), group: bus },
        { ...hit("later", 0.1, 8), group: bus },
      )
    }
    const shared = play(0.04)
    expect(shared.trigger).toMatchObject({ _tag: "Bus", name: group.name })
    expect(shared.trigger?.level).toBeCloseTo(20 * Math.log10(1.3), 5)
    expect(play(0.16).trigger).toMatchObject({ _tag: "Sound", name: "kick" })
    expect(play(0.08).trigger).toMatchObject({ _tag: "Sound", name: "kick" })
  })

  it("keeps a shared filter separate from a sound with the group's name", () => {
    const filters: Clip["filters"] = [{ _tag: "Width", amount: 0.5 }]
    const bus = { ...group, strip: { filters, inserts: [] } }
    const pair = [
      { ...hit("kick", 0.3), group: bus },
      { ...hit("tap", 0.3), group: bus },
    ]
    expect(peak(...pair, hit(group.name, 0.6), hit("bell", 0.95)).trigger?.name).toBe("bell")
    expect(peak(...pair, hit("bell", 0.5)).trigger).toMatchObject({ _tag: "Bus", name: group.name })
  })
})

describe("mix", () => {
  it.effect("matches streaming the whole mix through the limiter, including an attack across a block boundary", () =>
    Effect.gen(function* () {
      const native = yield* NativeAudio.audio
      if (native === undefined) return yield* Effect.die("Missing native mixer")
      const short = { ...video, durationInFrames: 9 }
      const window = { startFrame: Film.FrameIndex.make(0), totalFrames: short.durationInFrames }
      for (const peak of [0, 1.6]) {
        const score = tone(0.4, 0.1)
        score[12_288] = peak
        const clips = [
          clip({ channels: [score, score], role: "music", gain: 0.93 }),
          clip({ channels: [tone(0.16, 0.08)], role: "effects", startFrame: 3, gain: 0.39 }),
          clip({ channels: [tone(0.1, 0.17)], role: "dialogue", startFrame: 1 }),
        ]
        const expected = mixApart({ clips, video: short, window })
        const actual = mixApart({ clips, video: short, addSamples: native.addSamples })
        expect(actual.peak).toBe(expected.peak)
        expect(actual.pulled).toBe(expected.pulled)
        expect(actual.trigger).toEqual(expected.trigger)
        if (peak > 0) expect(actual.trigger?.frame).toBe(6)
        else expect(actual.trigger).toBeUndefined()
        expect(actual.pulled > 0).toBe(peak > 0)
        for (const [channel, samples] of actual.audio.entries()) {
          expect(samples.every((value, index) => Object.is(value, expected.audio[channel]?.[index]))).toBe(true)
        }
      }
    }).pipe(Effect.provide(services)),
  )

  it("places a clip on the sample its frame starts on, as long as the film", () => {
    const impulse = new Float32Array(10)
    impulse[0] = 0.5
    const audio = mix({ clips: [clip({ channels: [impulse, impulse], startFrame: 7 })], video })
    const { samplesAt, totalSamples } = extent(video)
    expect(audio[0]?.length).toBe(totalSamples)
    expect(audio[0]?.findIndex((value) => value !== 0)).toBe(samplesAt(7))
    expect(audio[0]?.[samplesAt(7)]).toBeCloseTo(0.5, 6)
  })

  it("hears one channel from the middle, 3 dB down in each ear", () => {
    const audio = mix({ clips: [clip({ channels: [tone(1, 0.4)] })], video })
    expect(rms(audio[0], 0, sampleRate)).toBeCloseTo((0.4 / Math.SQRT2) * Math.SQRT1_2, 3)
    expect(rms(audio[1], 0, sampleRate)).toBeCloseTo((0.4 / Math.SQRT2) * Math.SQRT1_2, 3)
  })

  it("takes a clip at another rate to the mix's, its pitch and length kept", () => {
    const audio = mix({
      clips: [clip({ channels: [tone(1, 0.4, 24_000), tone(1, 0.4, 24_000)], sampleRate: 24_000 })],
      video,
    })
    const left = audio[0]
    // Ends within a few samples of a second.
    let end = left?.length ?? 0
    while (end > 0 && Math.abs(left?.[end - 1] ?? 0) < 1e-4) end--
    expect(Math.abs(end - sampleRate)).toBeLessThan(8)
    // 440 cycles in the second: as many upward zero crossings.
    let crossings = 0
    for (let index = 1; index < sampleRate; index++) {
      if ((left?.[index - 1] ?? 0) < 0 && (left?.[index] ?? 0) >= 0) crossings++
    }
    expect(Math.abs(crossings - 440)).toBeLessThanOrEqual(1)
  })

  it("turns a clip by its gain, and sums what plays at once", () => {
    const [a, b] = [tone(1, 0.2), tone(1, 0.2)]
    const audio = mix({ clips: [clip({ channels: [a, a], gain: 0.5 }), clip({ channels: [b, b], gain: 1 })], video })
    expect(rms(audio[0], 0, sampleRate)).toBeCloseTo(0.3 / Math.SQRT2, 3)
  })

  it("reports the actual level of a music peak after ducking under speech", () => {
    const hit = new Float32Array(sampleRate * 2)
    const at = sampleRate * 1.5
    hit[at] = 8
    const mixed = mixApart({
      strips: ducking,
      clips: [
        clip({ name: "snare", channels: [hit], role: "music" }),
        clip({ name: "line", channels: [tone(2, 0.25)], role: "dialogue" }),
      ],
      video,
    })
    expect(mixed.trigger).toMatchObject({ name: "snare", frame: 37 })
    const under = mixed.under[0]?.[at] ?? 0
    expect(under).toBeLessThan(8)
    expect(mixed.trigger?.level).toBeCloseTo(20 * Math.log10(under), 5)
  })

  it("ducks the music under the voices, and only while they speak", () => {
    const music = programme(4).map((channel) => channel.map((sample) => sample * 0.5))
    const voice = tone(1, 0.3)
    const alone = mixApart({ clips: [clip({ channels: music, role: "music" })], video })
    const ducked = mixApart({
      strips: ducking,
      clips: [clip({ channels: music, role: "music" }), clip({ channels: [voice], role: "dialogue", startFrame: 25 })],
      video,
    })
    // Under the voice, from 1 s to 2 s, the music is quieter than alone; before it, the same.
    const under = (from: number, to: number) => rms(ducked.under[0], from * sampleRate, to * sampleRate)
    const before = (from: number, to: number) => rms(alone.under[0], from * sampleRate, to * sampleRate)
    expect(20 * Math.log10(under(1.2, 1.9) / before(1.2, 1.9))).toBeLessThan(-1)
    expect(Math.abs(20 * Math.log10(under(0.1, 0.9) / before(0.1, 0.9)))).toBeLessThan(0.1)
    // The voice stem is the voice alone.
    expect(rms(ducked.voice[0], 0, sampleRate)).toBeLessThan(1e-6)
    expect(rms(ducked.voice[0], 1.1 * sampleRate, 1.9 * sampleRate)).toBeGreaterThan(0.1)
  })

  it("holds the mix under the ceiling between samples too", () => {
    const loud = programme(3).map((channel) => channel.map((sample) => sample * 3))
    const audio = mix({ clips: [clip({ channels: loud })], video })
    expect(truePeak(audio)).toBeLessThanOrEqual(20 * Math.log10(0.84) + 0.05)
  })

  it("gives a part of the film as the whole film's mix has it there", () => {
    const music = programme(4)
    const clips = [
      clip({ channels: music, role: "music" }),
      clip({ channels: [tone(1, 0.3)], role: "dialogue", startFrame: 30 }),
    ]
    const whole = mix({ clips, video })
    const part = mix({
      clips,
      video: { ...video, durationInFrames: 40 },
      window: { startFrame: Film.FrameIndex.make(20), totalFrames: video.durationInFrames },
    })
    const { samplesAt } = extent(video)
    expect(part[0]?.length).toBe(samplesAt(40))
    expect(part[0]).toEqual(whole[0]?.slice(samplesAt(20), samplesAt(20) + samplesAt(40)))
  })
})

it("credits a return and its dry signal to the same playback at every stage", () => {
  const filters: Clip["filters"] = [{ _tag: "Width", amount: 0.5 }]
  // Halfway into the crossfade, neither half of the hit reaches the ceiling alone.
  const strip = { inserts: [{ filters, start: 0.035, end: 0.1 }] }
  for (const stage of ["group", "effects", "master"]) {
    const group = stage === "group" ? { name: "group Foley", strip } : undefined
    const clips = [
      { ...hit("kick", 1.2, 1), group },
      { ...hit("later", 0.1, 6), group },
    ]
    const mixed = mixApart({ clips, video, strips: stage === "group" ? {} : { [stage]: strip } })
    expect(mixed.trigger).toMatchObject({ _tag: "Sound", name: "kick", index: 0 })
    expect(mixed.trigger?.level).toBeCloseTo(20 * Math.log10(1.2), 5)
  }
})

it("distinguishes an echo feeding a later effect from the gap before its first repeat", () => {
  const echo: Clip["filters"] = [{ _tag: "Echo", delay: Duration.millis(200), decay: 0.5, spread: 0 }]
  const width: Clip["filters"] = [{ _tag: "Width", amount: 0.5 }]
  const probe = (frame: number) => {
    const start = frame / video.fps
    const clips = [clip({ channels: [tone(0.04, 0.1)] }), clip({ channels: [tone(0.04, 0.2)], startFrame: frame })]
    const mixed = mixApart({
      video: { ...video, durationInFrames: 10 },
      clips,
      strips: {
        effects: { inserts: [{ start: 0, end: 0.04, filters: echo }] },
        master: { inserts: [{ start, end: start + 0.04, filters: width }] },
      },
    })
    return mixed.balance(
      { _tag: "Sound", index: 1, through: [] },
      "effects",
      start * sampleRate,
      (start + 0.04) * sampleRate,
    )
  }
  expect(probe(2)).toMatchObject({ _tag: "Measured", margin: Infinity })
  expect(probe(5)).toMatchObject({ _tag: "Shared", stage: "master" })
})

it("keeps both inputs when their samples cancel before a second insert", () => {
  const filters: Clip["filters"] = [{ _tag: "Width", amount: 0.5 }]
  const both = { start: 0, end: 0.2, filters }
  const mixed = mixApart({
    video: { ...video, durationInFrames: 5 },
    clips: [0.1, -0.1].map((level) => clip({ channels: [tone(0.2, level)] })),
    strips: { effects: { inserts: [both] }, master: { inserts: [both] } },
  })
  expect(mixed.audio.every((channel) => channel.every((value) => value === 0))).toBe(true)
  expect(mixed.balance({ _tag: "Sound", index: 0, through: [] }, "effects", 0, 9600)).toMatchObject({
    _tag: "Shared",
    stage: "effects",
  })
})
