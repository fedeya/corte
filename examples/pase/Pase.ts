import { Sequence, Video, VideoUI } from "corte"
import type { Audio } from "corte"
import { Effect } from "effect"
import { score as cuboScore } from "../cubo/score.ts"
import { World as CuboWorld } from "../cubo/model.ts"
import { World } from "./model.ts"
import { reels } from "./program.ts"
import { score } from "./score.ts"
import { sounds } from "./sounds.ts"
import { Arrive, Dusk, End, Finale, Inside, Nightfall, Out, Projector, Show } from "./shots.ts"
import type { Part } from "./shots.ts"
import { fps, height, lengthOf, parts, width } from "./timeline.ts"
import type { PartName } from "./timeline.ts"

// Pase: the premiere of Cubo at a drive-in, with foxes for an audience. In Spanish a "pase" is a
// screening, and what you say to let someone in.

const font = (file: string) => new URL(`../cuadro/assets/fonts/${file}`, import.meta.url)

const assets = {
  fonts: {
    Body: font("Inter-SemiBold.otf"),
    Bold: font("Inter-Bold.otf"),
    Black: font("InterDisplay-Black.otf"),
    Mono: font("JetBrainsMono-Medium.ttf"),
  },
  defaultFont: "Body",
  sources: [World, CuboWorld],
}

// What the drive-in's speakers do to a film: no lows, no highs, a little grit, and the slap of the
// sound off the screen and the trees.
const speakers: ReadonlyArray<Audio.Filter> = [
  { kind: "highpass", frequency: 320 },
  { kind: "lowpass", frequency: 3800 },
  { kind: "drive", amount: 0.25 },
  { kind: "echo", delay: 0.21, decay: 0.28 },
]

/** Pase's score, Cubo's through the speakers when the screen plays it, and the sounds. */
const audio = Effect.sync(() => {
  const film = cuboScore()
  return {
    clips: [
      { source: { kind: "wav", bytes: score() }, role: "music", gain: 0.8 } as const,
      ...reels
        .filter((reel) => reel.heard !== "muted")
        .map((reel) => ({
          source: { kind: "wav", bytes: film } as const,
          role: "music" as const,
          startFrame: reel.at,
          trimStartInFrames: reel.from,
          durationInFrames: reel.frames,
          gain: reel.heard === "speakers" ? 0.9 : 0.8,
          ...(reel.heard === "speakers" ? { filters: speakers } : {}),
        })),
      ...sounds,
    ],
  }
})

const drawn: Readonly<Record<PartName, Part>> = {
  dusk: Dusk,
  arrive: Arrive,
  night: Nightfall,
  projector: Projector,
  show: Show,
  inside: Inside,
  out: Out,
  finale: Finale,
  end: End,
}

/** A part as a view: drawn at the shot's moment, with the composition's fonts. */
const view = (name: PartName) =>
  Video.view({
    name,
    reads: { time: Video.Time, fonts: Video.Fonts },
    view: (h) => drawn[name](h, h.reads.time, { fonts: h.reads.fonts }),
  })

const shot = (name: PartName): Sequence.Shot<VideoUI.SceneTreeError> => ({
  name,
  durationInFrames: lengthOf(name),
  render: VideoUI.shot(view(name)),
})

export default Sequence.make({
  format: { width, height, fps },
  assets,
  scenes: [shot(parts[0].name), ...parts.slice(1).map(({ name }) => shot(name))],
  audio,
})
