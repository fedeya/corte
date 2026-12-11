import { Captions, Film, Tempo, Transition } from "corte-video"
import { Effect } from "effect"
import { color, font } from "./look.ts"
import { section } from "./score.ts"
import { button, cast, hook, turn } from "./script.ts"
import { Button, Hook, Landing, Turn } from "./shots.ts"
import { fps, height, type ShotName, shots, width } from "./timeline.ts"

// The film: its assets and its shots in order, each lasting exactly its bars while its script in
// script.ts says its lines and plays its sounds and its section of the score plays under it; the
// captions over it.
//
//   bunx corte strip Film.ts --shot Hook --frames 0,6,12,30,60,119 --output out/hook.png
//   bunx corte timeline Film.ts
//   bunx corte listen Film.ts       the voices over the music, the loudness
//   ./animatic.sh                   each shot's key poses over the soundtrack
//   bunx corte render Film.ts --output out/film.mp4 --loudness -14 --incremental

const assets = {
  // The faces in look.ts; text that names none is set in the first.
  fonts: [font.body, font.display],
  // Sound files the script plays, Assets.sound(name, new URL("./assets/…", import.meta.url), { role,
  // points }): a track, a recording.
  sounds: [],
}

/**
 * A shot's options for its bars: the tempo it sets, when it sets one, from its start, and a length
 * of exactly its bars. A script that returns sooner holds to them; one that runs past them fails the
 * layout, saying by how much, instead of pushing every cut after it off the music: give the shot
 * another bar or the script fewer words. A film led by its voice instead leaves `length` out and
 * ends each script on `Tempo.next("bar", { orNow: true })`: references/project.md.
 */
const forBars = Effect.fn("forBars")(function* (name: ShotName) {
  const shot = shots.find((candidate) => candidate.name === name)
  if (shot !== undefined && "bpm" in shot) yield* Tempo.set({ bpm: shot.bpm })
  return { length: yield* Tempo.bars(shot?.bars ?? 1) }
})

/** A shot's script with its section of the score under it, from its first beat until the shot ends. */
const scored = <A, E, R>(name: ShotName, script: Effect.Effect<A, E, R>) =>
  Effect.andThen(Effect.forkScoped(section(name)), script)

const timeline = () =>
  Effect.gen(function* () {
    yield* Film.shot(Hook, scored("Hook", hook), yield* forBars("Hook"))
    yield* Film.shot(Turn, scored("Turn", turn), yield* forBars("Turn"))
    yield* Film.shot(Button, scored("Button", button), yield* forBars("Button"))
    // Only the picture and the music: it calls back to the hook without a line or a sound cue.
    yield* Film.shot(Landing, scored("Landing", Effect.void), {
      ...(yield* forBars("Landing")),
      transition: Transition.slide("0.4 seconds"),
    })
  })

/**
 * The film before its voices are cast, so a test lays it out with voices of its own, without the
 * models: `film.pipe(Film.provide(Narrator.toLayer(tones)))`.
 */
export const film = Film.make({
  video: { width, height, fps },
  assets,
  timeline,
  captions: {
    linger: "0.4 seconds",
    draw: Captions.box({
      fontSize: 44,
      font: font.body,
      fill: color.ink,
      speakerFill: color.muted,
      background: color.ground,
      opacity: 0.85,
    }),
  },
}).pipe(Film.provide(Tempo.layer({ bpm: shots[0].bpm })))

export default film.pipe(Film.provide([...cast]), Film.entry)
