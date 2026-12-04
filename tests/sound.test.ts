import { expect, it } from "@effect/vitest"
import { Audio, Sound } from "corte"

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

const bytesOf = (clip: Sound.Clip) => {
  if (clip.source.kind !== "wav") throw new Error("Expected a generated WAV")
  return clip.source.bytes
}

const peak = (wav: Uint8Array) => {
  const view = new DataView(wav.buffer, wav.byteOffset + 44, wav.byteLength - 44)
  let loudest = 0
  for (let at = 0; at + 2 <= view.byteLength; at += 2) {
    loudest = Math.max(loudest, Math.abs(view.getInt16(at, true)) / 32_768)
  }
  return loudest
}

it("synthesizes every effect as an audible WAV clip, the same every time", () => {
  for (const [name, sound] of Object.entries(effects)) {
    const clip = Sound.clip(sound, { startFrame: 12, gain: 0.5 })
    expect(clip.startFrame, name).toBe(12)
    expect(clip.gain, name).toBe(0.5)
    const wav = bytesOf(clip)
    expect(Audio.audioSeconds(wav), name).toBeGreaterThan(0.05)
    expect(peak(wav), name).toBeGreaterThan(0.05)
    expect(bytesOf(Sound.clip(sound)), name).toEqual(wav)
  }
  expect(Audio.audioSeconds(bytesOf(Sound.clip(Sound.whoosh({ length: "1 seconds" }))))).toBeCloseTo(1, 3)
  const tone = Sound.custom(0.5, (age) => 0.5 * Math.sin(2 * Math.PI * 440 * age))
  expect(Audio.audioSeconds(bytesOf(tone))).toBeCloseTo(0.5, 3)
  expect(peak(bytesOf(tone))).toBeCloseTo(Math.tanh(0.5), 2)
})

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

it("keeps a sound's name and role on its clip", () => {
  const score = Sound.fromSamples("score", { sampleRate: 48_000, channels: [new Float32Array(480)], role: "music" })
  const clip = Sound.clip(score, { startFrame: 0 })
  expect(clip.role).toBe("music")
  expect(clip.source.kind === "wav" ? clip.source.name : undefined).toBe("score")
  expect(Sound.clip(Sound.impact).role).toBeUndefined()
  // Ambience ducks under the voices, on the music's bus, as in a film's mix.
  const rain = Sound.fromSamples("rain", { sampleRate: 48_000, channels: [new Float32Array(480)], role: "ambience" })
  expect(Sound.clip(rain).role).toBe("music")
})
