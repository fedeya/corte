import { Captions, Composition, Film, Sound, Tempo } from "corte"
import { Effect } from "effect"
import { color, font } from "./look.ts"
import { score } from "./score.ts"
import { button, cast, hook, landing, turn } from "./script.ts"
import { Button, Hook, Landing, Turn } from "./shots.ts"
import { bpmAt, fps, frames, height, type ShotName, shots, width } from "./timeline.ts"

// The film: its assets, the score under all of it, and its shots in order, each lasting exactly its
// bars while its script in script.ts says its lines and plays its sounds; the captions over it.
//
//   bunx corte strip Film.ts --scene Hook --frames 0,6,12,30,60,119 --output out/hook.png
//   bunx corte timeline Film.ts
//   ./animatic.sh            one still per shot over the soundtrack, in seconds
//   bunx corte render Film.ts --output out/film.mp4

const file = (name: string) => new URL(`./assets/${name}`, import.meta.url)

const assets = {
  // Static TTF or OTF files, one face each, with their licenses beside them: references/tools.md.
  fonts: { [font.display]: file("fonts/Display.ttf"), [font.body]: file("fonts/Body.ttf") },
  defaultFont: font.body,
  // Sound files the script plays, Assets.sound(name, file, { role, points }): a track, a recording.
  sounds: [],
}

/**
 * A shot's options for its bars: the tempo it sets, when it sets one, from its start, and a length
 * of exactly its bars. A script that returns sooner holds to them; one that runs past them fails the
 * layout, saying by how much, instead of pushing every cut after it off the music: give the shot
 * another bar or the script fewer words. A film led by its voice instead leaves `length` out and
 * ends each script on `Tempo.next("bar", { orNow: true })`: references/project.md.
 */
const forBars = (name: ShotName) =>
  Effect.gen(function* () {
    const shot = shots.find((candidate) => candidate.name === name)
    if (shot !== undefined && "bpm" in shot) yield* Tempo.set({ bpm: shot.bpm })
    return { length: yield* Tempo.bars(shot?.bars ?? 1) }
  })

const timeline = () =>
  Effect.gen(function* () {
    // From the film's start, under every shot, ducking under the voices.
    yield* Sound.play(score(), { gain: 0.5 })
    yield* Film.shot(Hook, hook, yield* forBars("Hook"))
    yield* Film.shot(Turn, turn, yield* forBars("Turn"))
    yield* Film.shot(Button, button, yield* forBars("Button"))
    yield* Film.shot(Landing, landing, { ...(yield* forBars("Landing")), enter: { kind: "slide", over: frames(12) } })
  })

export default Film.composition({
  video: { width, height, fps },
  assets,
  timeline,
  captions: {
    linger: "0.4 seconds",
    draw: Captions.box({
      fontSize: 44,
      family: font.body,
      fill: color.ink,
      speakerFill: color.muted,
      background: color.ground,
      opacity: 0.85,
    }),
  },
}).pipe(Composition.provide([Tempo.layer({ bpm: bpmAt(0) }), ...cast]), Composition.entry)
