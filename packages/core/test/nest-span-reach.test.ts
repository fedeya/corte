import { describe, expect, it } from "@effect/vitest"
import { Duration } from "effect"
import { Moment } from "corte-video"
import { sampleRate } from "@corte/audio/Signal"
import type { Filter, Role } from "../src/film/timing.ts"
import {
  type Bus,
  type Clip,
  type Insert,
  type Piece,
  reach,
  type Span,
  stems,
  type Strips,
} from "../src/audio/soundtrack.ts"

// What `reach` says of each clip is all a nest's mix needs for the spans asked: random mixes, of
// clips with and without filters, through voices and groups with filters and inserts, under inserts
// on roles and the master, mixed from only what it says, against the same mixes made whole.

/** Numbers from 0 to 1, the same ones for the same seed: mulberry32. */
const random = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const fps = 10
const seconds = 1
const video = { width: 2, height: 2, fps: Moment.FrameRate.make(fps), durationInFrames: seconds * fps }
const total = seconds * sampleRate
const roles: ReadonlyArray<Role> = ["dialogue", "music", "effects", "ambience"]

// Filters that keep what they heard, ring past what they're given, or both.
const filters: ReadonlyArray<Filter> = [
  { _tag: "Lowpass", frequency: 20 },
  { _tag: "Echo", delay: Duration.millis(40), decay: 0.6, spread: 0 },
  { _tag: "Reverb", tail: Duration.millis(150), wet: 0.5 },
  { _tag: "Tremolo", frequency: 3, depth: 0.5 },
]

const mixOf = (seed: number) => {
  const next = random(seed)
  const pick = <A>(from: ReadonlyArray<A>): A => {
    const found = from[Math.floor(next() * from.length)]
    if (found === undefined) throw new Error("nothing to pick")
    return found
  }
  const some = (chance: number) => (next() < chance ? [pick(filters)] : [])
  const inserts = (chance: number): ReadonlyArray<Insert> => {
    if (next() >= chance) return []
    const start = next() * seconds * 0.8
    return [{ filters: [pick(filters)], start, end: start + 0.05 + next() * 0.4 }]
  }
  const strip = () => ({ filters: some(0.4), inserts: inserts(0.5), gain: () => 0.8, pan: () => -0.2 })
  // A group goes out as its role, and so does what goes through it; a voice's lines are dialogue, and
  // go through a dialogue group or none.
  const groups = [
    { role: pick(roles), bus: { name: "group:a", strip: strip() } },
    { role: "dialogue" as const, bus: { name: "group:b", strip: next() < 0.5 ? strip() : { inserts: [] } } },
  ]
  const voices: ReadonlyArray<Bus> = [{ name: "voice:a", strip: strip() }]
  const clips: ReadonlyArray<Clip> = Array.from({ length: 2 + Math.floor(next() * 6) }, (_, index) => {
    const length = Math.round((0.01 + next() * 0.3) * sampleRate)
    const stereo = next() < 0.5
    const noise = () => Float32Array.from({ length }, () => 0.4 * (next() - 0.5))
    const voice = next() < 0.25 ? pick(voices) : undefined
    const group = next() < 0.4 ? (voice === undefined ? pick(groups) : groups[1]) : undefined
    return {
      channels: stereo ? [noise(), noise()] : [noise()],
      sampleRate,
      name: `clip ${index}`,
      startFrame: Math.floor(next() * video.durationInFrames),
      role: group?.role ?? (voice === undefined ? pick(roles) : "dialogue"),
      filters: some(0.3),
      gain: 0.5 + next() * 0.5,
      ...(next() < 0.5 ? { pan: next() * 2 - 1 } : {}),
      ...(voice === undefined ? {} : { voice }),
      ...(group === undefined ? {} : { group: group.bus }),
    }
  })
  const strips: Strips = {
    ...Object.fromEntries(roles.map((role) => [role, { inserts: inserts(0.3) }])),
    master: { inserts: inserts(0.5) },
  }
  const spans: ReadonlyArray<Span> = Array.from({ length: 1 + Math.floor(next() * 2) }, () => {
    const start = Math.floor(next() * total * 0.9)
    return { start, end: Math.min(total, start + 1 + Math.floor(next() * sampleRate * 0.2)) }
  })
  return { clips, strips, spans }
}

// The first sample of a frame, at the mix's rate.
const frameAt = (frame: number) => Math.ceil((frame * sampleRate) / fps)

/** `clip` with only `spans` of the mix kept, the rest silence: what a cut clip gives the mix there. */
const keptOnly = (clip: Clip, spans: ReadonlyArray<Span>): Clip => {
  const at = frameAt(clip.startFrame)
  const channels = clip.channels.map((samples) => {
    const out = new Float32Array(samples.length)
    for (const { start, end } of spans) {
      for (let index = Math.max(start, at); index < Math.min(end, at + samples.length); index++) {
        out[index - at] = samples[index - at] ?? 0
      }
    }
    return out
  })
  return { ...clip, channels }
}

/** A channel of `pieces` from sample `start` to `end`, silence where none holds it. */
const spanOf = (pieces: ReadonlyArray<Piece>, channel: number, start: number, end: number) => {
  const out = new Float32Array(end - start)
  for (const piece of pieces) {
    const samples = piece.channels[channel] ?? new Float32Array(0)
    const [from, to] = [Math.max(start, piece.at), Math.min(end, piece.at + samples.length)]
    if (to > from) out.set(samples.subarray(from - piece.at, to - piece.at), from - start)
  }
  return out
}

/**
 * How many samples of `spans` differ between a nest's mix made whole and made from only what `reach`
 * says of each clip, every role, both channels.
 */
const differingIn = ({ clips, strips, spans }: ReturnType<typeof mixOf>) => {
  const shapes = clips.map((clip) => ({ ...clip, at: frameAt(clip.startFrame), length: clip.channels[0]?.length ?? 0 }))
  const needs = reach({ shapes, strips, spans, total })
  const cut = clips.flatMap((clip, index) => {
    const needed = needs[index] ?? []
    return needed.length === 0 ? [] : [keptOnly(clip, needed)]
  })
  const whole = new Map(stems({ clips, video, strips }))
  const inPart = new Map(stems({ clips: cut, video, strips, spans }))
  let differing = 0
  for (const role of whole.keys()) {
    for (const { start, end } of spans) {
      for (const channel of [0, 1]) {
        const [expected, made] = [whole, inPart].map((mix) => spanOf(mix.get(role) ?? [], channel, start, end))
        for (let index = 0; index < end - start; index++) {
          if (made?.[index] !== expected?.[index]) differing++
        }
      }
    }
  }
  return differing
}

describe("what of a nest's mix a span needs", () => {
  // Eighty mixes take about 2 s alone, and more beside other test files: past the default 5 s.
  it("is enough to make the span as the whole mix has it, for random mixes", () => {
    for (let seed = 1; seed <= 80; seed++) {
      expect({ seed, differing: differingIn(mixOf(seed)) }).toEqual({ seed, differing: 0 })
    }
  }, 30_000)

  it("takes in what goes through a group whose insert rings past it, to the insert's end", () => {
    // A burst of 5 ms at 0.1 s through a group with a 20 Hz low-pass put on it until 0.9 s: what the
    // filter holds of it is still heard from 0.15 s, long after the burst.
    const group: Bus = {
      name: "group:a",
      strip: { inserts: [{ filters: [{ _tag: "Lowpass", frequency: 20 }], start: 0, end: 0.9 }] },
    }
    const burst = Float32Array.from({ length: 240 }, () => 0.5)
    const clip: Clip = {
      channels: [burst],
      sampleRate,
      name: "burst",
      startFrame: 1,
      role: "music",
      filters: [],
      gain: 1,
      group,
    }
    const spans = [{ start: Math.round(0.15 * sampleRate), end: Math.round(0.2 * sampleRate) }]
    expect(differingIn({ clips: [clip], strips: {}, spans })).toBe(0)
  })

  it("shares what a master's insert changes among the roles alike, whichever roles are mixed", () => {
    // A reverb on the master from the start: before the line at 0.2 s, it makes nothing but rounding
    // of the line, which goes to no role, so the music, not needed there, takes none of it either way.
    const noise = random(7)
    const line = Float32Array.from({ length: 4800 }, () => 0.4 * (noise() - 0.5))
    const clip = (role: Role, startFrame: number): Clip => ({
      channels: [line],
      sampleRate,
      name: role,
      startFrame,
      role,
      filters: [],
      gain: 1,
    })
    const strips: Strips = {
      master: {
        inserts: [{ filters: [{ _tag: "Reverb", tail: Duration.millis(150), wet: 0.5 }], start: 0, end: 0.4 }],
      },
    }
    const spans = [{ start: Math.round(0.15 * sampleRate), end: Math.round(0.25 * sampleRate) }]
    expect(differingIn({ clips: [clip("dialogue", 2), clip("music", 6)], strips, spans })).toBe(0)
  })
})

it("keeps a sidechain's earlier key while the detector releases into a trimmed nest", () => {
  const clips: Array<Clip> = [
    {
      name: "bed",
      role: "music",
      channels: [new Float32Array(total).fill(0.2)],
      sampleRate,
      filters: [],
      gain: 1,
      startFrame: 0,
    },
    {
      name: "line",
      role: "dialogue",
      channels: [new Float32Array(total / 2).fill(0.5)],
      sampleRate,
      filters: [],
      gain: 1,
      startFrame: 0,
    },
  ]
  const spans = [{ start: total * 0.6, end: total * 0.7 }]
  const insert: Insert = {
    start: 0,
    end: 1,
    filters: [
      {
        _tag: "Sidechain",
        sidechain: "dialogue",
        threshold: -20,
        ratio: 4,
        knee: 0,
        attack: Duration.millis(8),
        release: Duration.millis(400),
      },
    ],
  }
  for (const target of ["music", "master"]) {
    expect(differingIn({ clips, spans, strips: { [target]: { inserts: [insert] } } })).toBe(0)
  }
})
