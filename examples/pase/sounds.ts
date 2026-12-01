import { Sound } from "corte"
import { bulbCount, neon } from "./look.ts"
import { bursts } from "./shots.ts"
import { startOf } from "./timeline.ts"
import type { PartName } from "./timeline.ts"

// What the drive-in sounds like besides the music: crickets, the neon sign's buzz, foxes yipping
// as they sit, bulbs ticking on, the searchlights' switch, the projector's motor and its rattle, a
// dive into the screen and out of it, a cheer, and fireworks: a whistle up, a boom, a crackle.

type Clip = Sound.Clip

const at = (part: PartName, frame: number) => startOf(part) + Math.round(frame)
const tau = 2 * Math.PI

/** Crickets in the grass, louder as night falls: a few of them, each chirping at its own pace. */
const crickets = (): Clip => {
  const seconds = startOf("finale") / 30
  const nightAt = at("night", 60) / 30
  const voices = [
    { pitch: 4300, every: 0.71, offset: 0.1 },
    { pitch: 4650, every: 0.83, offset: 0.37 },
    { pitch: 4900, every: 0.62, offset: 0.52 },
    { pitch: 4150, every: 0.97, offset: 0.2 },
    { pitch: 5100, every: 0.77, offset: 0.66 },
  ]
  return Sound.custom(
    seconds,
    (age) => {
      // Quiet at dusk, full at night, softer under the film, gone for the fireworks.
      const level =
        Math.min(1, 0.25 + 0.75 * Math.max(0, Math.min(1, (age - 6) / (nightAt - 6)))) *
        (age > at("show", 0) / 30 ? 0.55 : 1) *
        Math.min(1, (seconds - age) / 1.5)
      let value = 0
      for (const { pitch, every, offset } of voices) {
        const into = (age + offset) % every
        // Three pulses a chirp, each 18 ms long, 30 ms apart.
        const pulse = into % 0.03
        if (into < 0.09 && pulse < 0.018) value += Math.sin(tau * pitch * age) * Math.sin((Math.PI * pulse) / 0.018)
      }
      return value * level * 0.05
    },
    { startFrame: 0, seed: 3 },
  )
}

/** A fox's yip: a short bark that jumps up in pitch and falls. */
const yip = (startFrame: number, pitch = 1, gain = 0.5): Clip =>
  Sound.custom(
    0.22,
    (age, noise) => {
      const glide = age < 0.04 ? 700 + (age / 0.04) * 800 : 1500 - (age - 0.04) * 3000
      const voice = Math.sin(tau * glide * pitch * age) + 0.4 * Math.sin(tau * glide * pitch * 2 * age) + noise() * 0.15
      return voice * Math.min(1, age * 300) * Math.exp(-age * 14) * 0.6
    },
    { startFrame, gain, seed: startFrame },
  )

/** A bulb ticking on: a high glassy tick. */
const tick = (startFrame: number, pitch: number): Clip =>
  Sound.custom(
    0.18,
    (age) =>
      Math.sin(tau * pitch * age) * Math.exp(-age * 40) * 0.5 +
      Math.sin(tau * pitch * 2.7 * age) * Math.exp(-age * 70) * 0.2,
    { startFrame, gain: 0.35 },
  )

/** The projector: a motor spinning up and a gate rattling at 24 frames a second, fading under the film. */
const projector = (startFrame: number): Clip =>
  Sound.custom(
    5,
    (age, noise) => {
      const speed = Math.min(1, age / 1.2)
      const motor = Math.sin(tau * (50 + 70 * speed) * age) * 0.25 + Math.sin(tau * (100 + 140 * speed) * age) * 0.1
      const gate = (age * 24 * speed) % 1
      const rattle = gate < 0.12 ? noise() * 0.5 * (1 - gate / 0.12) : 0
      return (motor + rattle) * Math.min(1, age * 4) * Math.min(1, (5 - age) / 2.5)
    },
    { startFrame, gain: 0.55, seed: 9 },
  )

/** The neon sign: a crackle each time it catches, and a hum once it holds. */
const neonSign = (): ReadonlyArray<Clip> => {
  const start = 150
  const catches: Array<number> = []
  for (let frame = start; frame < start + 45; frame++) {
    const lit = neon(frame, start) > 0.5
    const before = neon(frame - 1, start) > 0.5
    if (lit && !before) catches.push(frame)
  }
  return [
    ...catches.map((frame) => Sound.zap({ startFrame: at("dusk", frame), gain: 0.25 })),
    Sound.custom(
      4,
      (age) =>
        (Math.sin(tau * 120 * age) * 0.6 + Math.sin(tau * 240 * age) * 0.3 + Math.sin(tau * 360 * age) * 0.15) *
        Math.min(1, age * 6) *
        Math.min(1, (4 - age) / 2) *
        0.12,
      { startFrame: at("dusk", start + 41), gain: 0.6 },
    ),
  ]
}

/** A firework: its rocket's whistle, the boom, and a crackle as it falls. */
const firework = (burst: { readonly at: number }, which: number): ReadonlyArray<Clip> => {
  const boom = at("finale", burst.at * 30)
  return [
    Sound.custom(
      0.7,
      (age) => Math.sin(tau * (900 * age + 1100 * age * age)) * Math.sin((Math.PI * age) / 0.7) * 0.18,
      { startFrame: Math.max(0, boom - 21), gain: 0.5 },
    ),
    Sound.custom(
      1.6,
      (age, noise) =>
        Math.sin(tau * (40 + 60 * Math.exp(-age * 10)) * age) * Math.exp(-age * 4) * 0.8 +
        noise() * Math.exp(-age * 9) * 0.5,
      { startFrame: boom, gain: 0.7, seed: 40 + which },
    ),
    Sound.custom(
      1.6,
      (age, noise) => {
        const crackle = noise() > 0.985 - 0.02 * Math.exp(-age * 2) ? noise() : 0
        return crackle * Math.exp(-age * 1.5) * 0.9
      },
      { startFrame: boom + 6, gain: 0.35, seed: 70 + which },
    ),
  ]
}

export const sounds: ReadonlyArray<Clip> = [
  crickets(),
  ...neonSign(),
  // The audience sits, a yip here and there.
  ...[1, 5, 8, 12, 16].map((index, which) => yip(at("arrive", 58 + index * 6), 0.9 + which * 0.06, 0.4)),
  // Every other bulb ticks on, higher as they go.
  ...Array.from({ length: bulbCount / 2 }, (_, index) =>
    tick(at("night", Math.ceil(((index * 2 + 1) * 80) / bulbCount)), 2200 + index * 60),
  ),
  // The searchlights' switch.
  Sound.impact({ startFrame: at("night", 70), gain: 0.5 }),
  Sound.whoosh({ startFrame: at("night", 72), seconds: 0.9, gain: 0.35 }),
  // The projector starts, and its beam reaches the screen.
  projector(at("projector", 16)),
  Sound.shing({ startFrame: at("projector", 26), gain: 0.35 }),
  // Into the screen, and the cartoon inside it.
  Sound.whoosh({ startFrame: at("inside", 26), seconds: 1.2, gain: 0.7 }),
  Sound.pop({ startFrame: at("inside", 60), gain: 0.8 }),
  // Out again, and the audience on its feet.
  Sound.whoosh({ startFrame: at("out", 0), seconds: 1, gain: 0.6 }),
  ...Array.from({ length: 16 }, (_, index) =>
    yip(at("out", 30 + ((index * 37) % 70)), 0.85 + (index % 5) * 0.08, 0.35),
  ),
  // The fireworks.
  ...bursts.flatMap(firework),
  Sound.chime({ startFrame: at("end", 4), notes: [84, 88, 91, 96], gain: 0.35 }),
]
