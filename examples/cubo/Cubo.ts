import { Composition, Sequence, Video, VideoUI } from "corte"
import { Effect } from "effect"
import type { Ctx, Part } from "./look.ts"
import { World } from "./model.ts"
import { score } from "./score.ts"
import { sounds } from "./sounds.ts"
import { Fractal, March, Stop } from "./crowd.ts"
import { Aerial, DeletePart, End, Eyes, Jk, Party } from "./finale.ts"
import { PromptPart, v1, v10, v11, v2, v3, v4, v5, v6, v7, v8, v9 } from "./versions.ts"
import { fps, height, lengthOf, type PartName, parts, width } from "./timeline.ts"

// Cubo: the default cube, asked to make itself better, does, one feature of corte at a time,
// and then doesn't stop. In Spanish a "cubo" is a cube, and a bucket.

const font = (file: string) => new URL(`../cuadro/assets/fonts/${file}`, import.meta.url)

const assets = {
  fonts: {
    Body: font("Inter-SemiBold.otf"),
    Bold: font("Inter-Bold.otf"),
    Black: font("InterDisplay-Black.otf"),
    Mono: font("JetBrainsMono-Medium.ttf"),
  },
  defaultFont: "Body",
  sources: [World],
}

const drawn: Readonly<Record<PartName, Part>> = {
  prompt: PromptPart,
  v1,
  v2,
  v3,
  v4,
  v5,
  v6,
  v7,
  v8,
  v9,
  v10,
  v11,
  fractal: Fractal,
  march: March,
  stop: Stop,
  delete: DeletePart,
  eyes: Eyes,
  jk: Jk,
  party: Party,
  aerial: Aerial,
  end: End,
}

/** A part as a view: drawn at the shot's moment, with the composition's fonts. */
const view = (name: PartName) =>
  Video.view({
    name,
    reads: { time: Video.Time, fonts: Video.Fonts },
    view: (h) => drawn[name](h, h.reads.time, { fonts: h.reads.fonts } satisfies Ctx),
  })

const shot = (name: PartName): Sequence.Shot<VideoUI.SceneTreeError> => ({
  name,
  durationInFrames: lengthOf(name),
  render: VideoUI.shot(view(name)),
})

export default Composition.entry(
  Sequence.make({
    format: { width, height, fps },
    assets,
    scenes: [shot(parts[0].name), ...parts.slice(1).map(({ name }) => shot(name))],
    audio: Effect.sync(() => ({
      clips: [{ source: { kind: "wav", bytes: score() }, role: "music", gain: 0.75 }, ...sounds],
    })),
  }),
)
