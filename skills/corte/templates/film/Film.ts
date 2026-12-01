import { Audio, Captions, Composition, Sequence, Video, VideoUI } from "corte"
import { Effect, Schema } from "effect"
import { color, type Ctx, font, type Part } from "./look.ts"
import { score } from "./score.ts"
import { clips, moments } from "./script.ts"
import { Button, Hook, Landing, Turn } from "./shots.ts"
import { fps, height, lengthOf, shots, type ShotName, startOf, width } from "./timeline.ts"

// The film: its assets, its shots in the order timeline.ts gives them, the voices, sounds and
// moments of script.ts on each shot, the score under all of it, and the captions over it.
//
//   bunx corte strip Film.ts --scene hook --frames 0,6,12,30,60,119 --output out/hook.png
//   bunx corte timeline Film.ts
//   ./animatic.sh            one still per shot over the soundtrack, in seconds
//   bunx corte render Film.ts --output out/film.mp4

const file = (name: string) => new URL(`./assets/${name}`, import.meta.url)

const assets = {
  // Static TTF or OTF files, one face each, with their licenses beside them: references/tools.md.
  fonts: {
    [font.display]: file("fonts/Display.ttf"),
    [font.body]: file("fonts/Body.ttf"),
  },
  defaultFont: font.body,
}

const parts: Readonly<Record<ShotName, Part>> = { hook: Hook, turn: Turn, button: Button, landing: Landing }

const ShotProps = Schema.Struct({
  frame: Composition.FrameIndex,
  global: Composition.FrameIndex,
  cues: Audio.Cues,
  fonts: Video.Fonts,
})

/**
 * What a shot knows, `here` being the shot that is drawing and `of` the one being drawn (another
 * shot, for a callback or a cold open): cues come in `of`'s own frames, and a wrong name fails
 * loudly with the names there are.
 */
const context = (fonts: Video.Fonts, cues: Audio.Cues, global: number, here: ShotName, of: ShotName): Ctx => {
  const shift = startOf(here) - startOf(of)
  return {
    fonts,
    global,
    cue: (name) => {
      const found = cues[name]
      if (found === undefined) throw new Error(`No cue is named "${name}": there are ${Object.keys(cues).join(", ")}`)
      return { start: found.start + shift, end: found.end + shift }
    },
    shot: (h, name, frame) => parts[name](h, frame, context(fonts, cues, startOf(name) + frame, here, name)),
  }
}

const view = (name: ShotName) => Video.view({
  name,
  props: ShotProps,
  view: (h, { frame, global, cues, fonts }) => parts[name](h, frame, context(fonts, cues, global, name, name)),
})

const shot = (entry: typeof shots[number]): Sequence.Shot<VideoUI.SceneTreeError> => {
  const declared = moments[entry.name]
  return {
    name: entry.name,
    durationInFrames: lengthOf(entry.name),
    ...("transition" in entry ? { transition: entry.transition } : {}),
    ...(declared === undefined ? {} : { cues: declared }),
    clips: clips[entry.name],
    render: VideoUI.shot(view(entry.name), (frame, at) => ({ frame, global: at.global, cues: at.cues, fonts: at.fonts })),
  }
}

const [first, ...rest] = shots

export default Sequence.make({
  format: { width, height, fps },
  assets,
  scenes: [shot(first), ...rest.map(shot)],
  audio: Effect.sync(() => ({
    duckMusic: true,
    clips: [{ source: { kind: "wav", bytes: score() }, role: "music", gain: 0.5 }],
  })),
  captions: {
    lingerFrames: 12,
    draw: Captions.box({ fontSize: 44, family: font.body, fill: color.ink, speakerFill: color.muted, background: color.ground, opacity: 0.85 }),
  },
})
