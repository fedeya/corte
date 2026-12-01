import { Animation, Sound } from "corte"
import { startOf } from "./timeline.ts"
import type { PartName } from "./timeline.ts"

// What everything sounds like besides the score: keys typed and Enter struck, bubbles that open
// and swallow the frame, parts that pop on, a dash, a power cut, a tear, confetti.

type Clip = Sound.Clip

const at = (part: PartName, frame: number) => startOf(part) + Math.round(frame)

/** A key for each character typed from `start` at `rate` characters a frame, and Enter after. */
const typed = (part: PartName, text: string, start: number, rate: number, enter?: number): ReadonlyArray<Clip> => [
  ...Animation.graphemes(text).map((_, index) =>
    Sound.click({ startFrame: at(part, start + (index + 1) / rate), gain: 0.35 + ((index * 7) % 5) * 0.05 }),
  ),
  ...(enter === undefined ? [] : [Sound.clack({ startFrame: at(part, enter), gain: 0.7 })]),
]

/** A bubble opens with a bloop, and swallows the frame with a whoosh. */
const bubble = (part: PartName, opens: number, length: number): ReadonlyArray<Clip> => [
  Sound.custom(0.35, (age) => Math.sin(2 * Math.PI * (300 * age + 900 * age * age)) * Math.exp(-age * 9) * 0.5, {
    startFrame: at(part, opens),
    gain: 0.7,
  }),
  Sound.whoosh({ startFrame: at(part, opens + (length - opens) * 0.55), seconds: 0.5, gain: 0.8 }),
]

/** A drop of water on glass. */
const drip = (startFrame: number): Clip =>
  Sound.custom(
    0.6,
    (age) => Math.sin(2 * Math.PI * (1400 - 500 * Math.min(1, age * 20)) * age) * Math.exp(-age * 10) * 0.4,
    { startFrame, gain: 0.6 },
  )

export const sounds: ReadonlyArray<Clip> = [
  ...typed("prompt", "make it better", 30, 0.55, 82),
  Sound.whoosh({ startFrame: at("prompt", 138), seconds: 0.8, gain: 0.7 }),
  ...bubble("v1", 100, 180),
  ...bubble("v2", 70, 120),
  ...bubble("v3", 76, 120),
  ...bubble("v4", 80, 120),
  Sound.pop({ startFrame: at("v5", 18), gain: 0.6 }),
  Sound.pop({ startFrame: at("v5", 34), gain: 0.6 }),
  Sound.pop({ startFrame: at("v5", 56), gain: 0.9 }),
  ...bubble("v5", 80, 120),
  Sound.pop({ startFrame: at("v6", 6), gain: 0.9 }),
  Sound.pop({ startFrame: at("v6", 20), gain: 0.9 }),
  ...bubble("v6", 84, 120),
  ...bubble("v7", 82, 120),
  ...bubble("v8", 34, 60),
  Sound.chime({ startFrame: at("v9", 26), notes: [96, 100], gain: 0.4 }),
  ...bubble("v9", 34, 60),
  Sound.whoosh({ startFrame: at("v10", 10), seconds: 0.6, gain: 1 }),
  ...bubble("v10", 34, 60),
  Sound.pop({ startFrame: at("v11", 10), gain: 0.9 }),
  Sound.pop({ startFrame: at("v11", 32), gain: 0.9 }),
  Sound.pop({ startFrame: at("v11", 34), gain: 0.7 }),
  ...typed("stop", "stop", 18, 0.45, 18 + 9 + 8),
  ...typed("stop", "stop!!", 70, 0.45, 70 + 14 + 8),
  ...typed("stop", "please", 124, 0.45, 124 + 14 + 8),
  ...typed("delete", "delete the default cube", 14, 0.55, 66),
  Sound.powerDown({ startFrame: at("delete", 66), gain: 0.6 }),
  Sound.custom(0.3, (age) => Math.sin(2 * Math.PI * (120 - 60 * age) * age) * Math.exp(-age * 12) * 0.6, {
    startFrame: at("eyes", 100),
    gain: 0.6,
  }),
  drip(at("eyes", 120)),
  ...typed("jk", "jk. let's make a movie together", 26, 0.75, 80),
  Sound.pop({ startFrame: at("jk", 70), gain: 0.8 }),
  Sound.chime({ startFrame: at("jk", 82), notes: [84, 88, 91], gain: 0.5 }),
  ...Array.from({ length: 6 }, (_, index) =>
    Sound.pop({ startFrame: at("party", index * 3), gain: 0.5 + index * 0.05 }),
  ),
  Sound.whoosh({ startFrame: at("aerial", 6), seconds: 1.2, gain: 0.7 }),
  Sound.chime({ startFrame: at("aerial", 104), notes: [84, 88, 91, 96], gain: 0.5 }),
  Sound.chime({ startFrame: at("end", 72), notes: [79, 84, 88], gain: 0.45 }),
]
