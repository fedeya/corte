import type * as Moment from "../moment.ts"
import type { Clip } from "./soundtrack.ts"
import * as Soundtrack from "./soundtrack.ts"
import { type Played, soundtrack } from "./placements.ts"
import { framesBefore } from "../time/frames.ts"
import { type HeardById, hear } from "./listening.ts"
import { type Listened, targetKey, type Timing } from "../film/timing.ts"

// What a cut listens to, analysed: the clips the mix plays, the ones each listening hears summed as
// they go into the mix, or the whole mix, then what a cut keeps of it. Only what `Mix.listen` asked
// for is mixed, so a film that listens to nothing mixes nothing here.

export type { Played } from "./placements.ts"

// Select the clips before summing, so a group processes its inputs together.
const hears = (of: Exclude<Listened["of"], "master">): ((clip: Clip) => boolean) => {
  if (typeof of === "string") return (clip) => clip.role === of
  switch (of._tag) {
    case "Group": {
      const group = targetKey(of)
      return (clip) => clip.group?.name === group
    }
    case "Voice":
      return (clip) => clip.source?.kind === "line" && clip.source.name === of.voice
    case "Sound":
      return (clip) => clip.source?.kind === "sound" && clip.source.index === of.index
    case "Nest":
      return (clip) => clip.source?.kind === "nest" && clip.source.index === of.placement
  }
}

// What each timing heard, at the frame rate it was heard at: preparing a film hears it, and
// `Movie.listen` reads the same, so it's analysed once.
const analysed = new WeakMap<Timing, Played & { readonly fps: Moment.FrameRate; readonly heard: HeardById }>()

/** What a cut keeps of each thing it listens to, by its listening's id, at `fps` frames a second. */
export const heardOf = (played: Played, fps: Moment.FrameRate): HeardById => {
  const known = analysed.get(played.timing)
  if (
    known !== undefined &&
    known.fps === fps &&
    known.sounds === played.sounds &&
    known.takes === played.takes &&
    known.nests === played.nests
  ) {
    return known.heard
  }
  const heard = analyse(played, fps)
  analysed.set(played.timing, { ...played, fps, heard })
  return heard
}

const analyse = (played: Played, fps: Moment.FrameRate): HeardById => {
  const { timing } = played
  if (timing.listenings.length === 0) return {}
  const frames = framesBefore(timing.end, fps)
  const { clips, strips } = soundtrack(played, fps)
  const video = { width: 2, height: 2, fps, durationInFrames: Math.max(1, frames) }
  const heard: Record<string, HeardById[string]> = {}
  let mixed: ReturnType<typeof Soundtrack.mix> | undefined
  for (const listened of timing.listenings) {
    const channels =
      listened.of === "master"
        ? (mixed ??= Soundtrack.mix({ clips, video, strips }))
        : Soundtrack.summed({ clips: clips.filter(hears(listened.of)), keys: clips, video, strips })
    const { hz } = listened
    heard[listened.id] = hear(channels, { frames, fps, hz })
  }
  return heard
}
