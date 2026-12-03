import { Sound, Speech } from "corte"
import type { ShotName } from "./timeline.ts"

// Who says what, and every sound, shot by shot, in each shot's own frames. A line with an `id`
// is a cue: the next line comes `after` it, a sound hits `at` it, and the picture reads it with
// `Video.cue(now, id)`. Nothing is counted by hand, and everything moves when a line changes.
//
// The words below are placeholders that say what each shot is for. Replace them with the
// script's, cast the voices (references/sound.md, Voices), and run `corte timeline` to see how
// long each line turned out once said.

type Clip = Sound.Clip

/** Who speaks, with which voice. Cast them for this film: these are only so the template runs. */
const cast = { NARRATOR: { model: "kokoro", voice: "bm_george", speed: 0.95 } } as const

interface Line {
  readonly id: string
  readonly startFrame?: number
  readonly after?: string
  readonly gap?: number
  /** The subtitle, when it should differ from the words said (a number written as digits), or
   * `false` for none. */
  readonly caption?: string | false
}

const say = (who: keyof typeof cast, text: string, line: Line): Clip =>
  Speech.say(text, { ...cast[who], speaker: who, ...line })

/** Moments each shot declares by name, in its own frames: cues with no sound of their own. */
export const moments: Partial<Readonly<Record<ShotName, Readonly<Record<string, number>>>>> = { hook: { punch: 0 } }

export const clips: Readonly<Record<ShotName, ReadonlyArray<Clip>>> = {
  hook: [
    Sound.clip(Sound.impact, { at: "punch", offset: 2, gain: 0.7 }),
    say("NARRATOR", "This is the hook.", { id: "hook", startFrame: 10 }),
  ],
  turn: [
    say("NARRATOR", "This shot says one thing,", { id: "setup", startFrame: 6 }),
    say("NARRATOR", "and then it changes.", { id: "change", after: "setup", gap: 6 }),
  ],
  button: [
    say("NARRATOR", "Then a pause.", { id: "pause", startFrame: 4 }),
    say("NARRATOR", "And the payoff.", { id: "payoff", after: "pause", gap: 20 }),
    Sound.clip(Sound.impact, { at: "payoff", offset: 2, gain: 0.9 }),
  ],
  landing: [],
}
