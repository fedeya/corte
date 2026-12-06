import type * as Moment from "../moment.ts"
import type { Clip } from "../render/soundtrack.ts"
import * as Soundtrack from "../render/soundtrack.ts"
import type * as Sound from "../sound.ts"
import { soundtrack } from "./film-sound.ts"
import { framesBefore } from "./frames.ts"
import { bandOf, type HeardById, hear } from "./listening.ts"
import type { Listened, Timing } from "./timeline.ts"

// What a cut listens to, analysed: the clips the mix plays, the ones each listening hears summed as
// they go into the mix, or the whole mix, then what a cut keeps of it. Only what `Mix.listen` asked
// for is mixed, so a film that listens to nothing mixes nothing here.

/** What a cut plays: its timing, and the sounds and takes its placements and lines name. */
export interface Played {
  readonly timing: Timing
  readonly sounds: ReadonlyMap<string, Sound.Sound>
  readonly takes: ReadonlyMap<string, Uint8Array>
}

// Whether a clip is part of what a listening hears.
const hears = (listened: Listened) => (clip: Clip) => {
  const { of } = listened
  switch (of._tag) {
    case "Mix":
      return true
    case "Role":
      return clip.role === of.role
    case "Voice":
      return clip.source?.voice === of.voice
    case "Sound":
      return clip.source?.sound === of.index
    case "Nest":
      return clip.source?.nest === of.placement
  }
}

// What each timing heard, at the frame rate it was heard at: preparing a film hears it, and
// `Movie.listen` reads the same, so it's analysed once.
const analysed = new WeakMap<Timing, Played & { readonly fps: Moment.FrameRate; readonly heard: HeardById }>()

/** What a cut keeps of each thing it listens to, by its listening's id, at `fps` frames a second. */
export const heardOf = (played: Played, fps: Moment.FrameRate): HeardById => {
  const known = analysed.get(played.timing)
  if (known !== undefined && known.fps === fps && known.sounds === played.sounds && known.takes === played.takes) {
    return known.heard
  }
  const heard = analyse(played, fps)
  analysed.set(played.timing, { ...played, fps, heard })
  return heard
}

const analyse = ({ timing, sounds, takes }: Played, fps: Moment.FrameRate): HeardById => {
  if (timing.listenings.length === 0) return {}
  const frames = framesBefore(timing.end, fps)
  const { clips, strips } = soundtrack({ timing, sounds, takes }, fps)
  const video = { width: 2, height: 2, fps, durationInFrames: Math.max(1, frames) }
  const heard: Record<string, HeardById[string]> = {}
  let mixed: ReturnType<typeof Soundtrack.mix> | undefined
  for (const listened of timing.listenings) {
    const all = listened.of._tag === "Mix"
    const channels = all
      ? (mixed ??= Soundtrack.mix({ clips, video, strips }))
      : Soundtrack.summed({ clips: clips.filter(hears(listened)), video, strips })
    const { hz } = listened
    heard[listened.id] = hear(hz === undefined ? channels : bandOf(channels, hz), { frames, fps, hz })
  }
  return heard
}
