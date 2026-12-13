import * as Match from "effect/Match"
import { FrameIndex } from "./value.ts"
import type * as Nests from "./nest-placements.ts"
import type { FramedLayout } from "./cut.ts"
import { describeTarget, InvalidValueError, type Problem, type Timing } from "./timing.ts"
import * as Moment from "../moment.ts"
import { seconds, secondsAt } from "./errors.ts"
import { framesBefore } from "../time/frames.ts"
import { overlayFrames } from "./shots.ts"

// What the layout says of an overlay no frame shows.
const neverSeen = (key: string, start: Moment.Moment) =>
  `The overlay "${key}", started at ${secondsAt(start)}, is on no frame of the film: it starts past the film's end, or it's taken off before the next frame, as one in an Effect.scoped of its own is. Start it sooner, or keep it on longer`

// What the layout found likely wrong, at the frame it's heard: what runs past the end, on the last.
// A problem's warning, in a cut that ends at `end`, its moments on the film's frames `frameOf` gives,
// and what runs past its end on `last`.
const warningOf = (problem: Problem, cut: Timing, frameOf: (moment: Moment.Moment) => FrameIndex, last: FrameIndex) =>
  Match.valueTags(problem, {
    SoundBeforeStart: (problem) => ({
      frame: FrameIndex.make(0),
      message: `"${problem.sound}" starts ${seconds(Moment.distance(problem.start, Moment.zero))} before the film: what plays before the film starts isn't heard`,
    }),
    SoundPastEnd: (problem) => ({
      frame: last,
      message: `"${problem.sound}" ends ${seconds(Moment.distance(cut.end, problem.end))} past the film's end, and what's past it isn't heard: end it sooner, or let a shot run until it's done`,
    }),
    LinePastEnd: (problem) => ({
      frame: last,
      message: `"${problem.voice}" says "${problem.text}" until ${seconds(Moment.distance(cut.end, problem.end))} past the film's end, and what's past it isn't heard: say it sooner, or let a shot run until it's said`,
    }),
    LinesOverlap: (problem) => ({
      frame: frameOf(problem.at),
      message: `"${problem.voice}" starts "${problem.second}" while still saying "${problem.first}": one voice says one line at a time, so wait for the first, or give the second another voice`,
    }),
    OverlayNeverSeen: (problem) => ({ frame: frameOf(problem.start), message: neverSeen(problem.key, problem.start) }),
    TempoSetInShot: (problem) => ({
      frame: frameOf(problem.at),
      message: `The shot "${problem.key}" changes the tempo inside it, at ${secondsAt(problem.at)}, but its length was worked out before, at the tempo then: set the tempo before the shot, then give it { length: yield* Tempo.bars(n) }`,
    }),
    ChangeChangesNothing: (problem) => ({
      frame: frameOf(problem.at),
      message: `${problem.change === "Fade" ? "Mix.fade" : problem.change === "Pan" ? "Mix.pan" : "Mix.insert"} on ${describeTarget(problem.target)} at ${secondsAt(problem.at)} changes nothing: ${
        problem.because === "lastsNoTime"
          ? "it lasts no time, as around an effect that takes none. Wrap it around the effect it's for, or end its Scope later"
          : problem.because === "noFilter"
            ? "it puts no filter. Give it the filters it's for, or leave it out"
            : problem.because === "nothingGoesThrough"
              ? "nothing goes through it while it lasts. Play what it's for through it while it lasts; a line or a sound in a Film.nest goes through the nest's own, so change it inside the nest"
              : "it sets the value already in force. Give it another, or leave it out"
      }`,
    }),
    MuteReleased: ({ at, start, until, target, source }) => {
      const name = Match.valueTags(source, {
        Sound: ({ index }) => cut.sounds[index]?.sound,
        Line: ({ index }) => cut.lines[index]?.text,
        Nest: ({ index }) => cut.nests[index]?.nest,
      })
      const how =
        typeof target !== "string" && target._tag === "Group"
          ? "Use Mix.stop on the group to cut it here"
          : "Stop the playback to cut it here"
      return {
        frame: frameOf(at),
        message: `The mute on ${describeTarget(target)} from ${secondsAt(start)} lifts at ${secondsAt(at)}. ${source._tag} #${source.index} "${name}" may return for ${seconds(Moment.distance(at, until))}, until ${secondsAt(until)}. ${how}, or set a release to bring it back gradually`,
      }
    },
    ListensToUnusedStrip: ({ at, target, inNest }) => ({
      frame: frameOf(at),
      message: `Mix.listen on ${describeTarget(target)} hears nothing: ${
        inNest
          ? "it is used inside a Film.nest. Listen there, or listen to the clip returned by Footage.play"
          : target._tag === "Group"
            ? "nothing goes through it here. Route a sound or line through this group, or leave the listening out"
            : "it says no line here. Listen to a voice that speaks, or leave it out"
      }`,
    }),
    NestNeverPlaced: (problem) => ({
      frame: frameOf(problem.at),
      message: `The nest "${problem.nest}" is laid out but placed nowhere: no frame shows it and nothing of it is heard. Play it with Footage.play, or leave it out`,
    }),
    Refused: ({ _tag, ...refused }) => ({
      frame: frameOf(refused.at),
      message: `${new InvalidValueError(refused).message}. The timeline caught it and played on without it: give it a value a film keeps, or catch only what you mean to`,
    }),
  })

// Zero-length overlays are reported by layout. Positive spans can also
// disappear when both ends fall in one frame. Use the same bounds as drawing.
const ownWarnings = (
  timing: Timing,
  fps: Moment.FrameRate,
  frameOf: (moment: Moment.Moment) => FrameIndex,
  last: FrameIndex,
) => {
  const warnings = timing.problems.map((problem) => warningOf(problem, timing, frameOf, last))
  const cut = { end: timing.end, fps, durationInFrames: framesBefore(timing.end, fps) }
  for (const overlay of timing.overlays) {
    if (!Moment.isLessThan(overlay.start, overlay.end)) continue
    const span = overlayFrames(overlay, cut)
    if (span.first === span.last) {
      warnings.push({ frame: frameOf(overlay.start), message: neverSeen(overlay.key, overlay.start) })
    }
  }
  return warnings
}

// What a cut, the film's or a nest's, found likely wrong, on its own frames, and what each nest it
// places at any depth found, in the nest's own time, on the frame its first placement plays it on.
// The film's also tells what a nest it never plays found, on its first frame.
export const warningsOf = (
  layout: Pick<FramedLayout, "timing" | "nests">,
  played: ReturnType<typeof Nests.firstPlayed>,
  fps: Moment.FrameRate,
) => {
  const last = FrameIndex.make(Math.max(0, framesBefore(layout.timing.end, fps) - 1))
  const frameOf = (moment: Moment.Moment) => FrameIndex.make(Math.min(last, Math.max(0, Moment.toFrame(moment, fps))))
  const first = FrameIndex.make(0)
  const inNests = [...layout.nests].flatMap(([name, { timing }]) => {
    const toFilm = played.get(name)
    const inNest = (moment: Moment.Moment) => (toFilm === undefined ? first : frameOf(toFilm(moment)))
    return ownWarnings(timing, fps, inNest, inNest(timing.end)).map((warning) => ({
      frame: warning.frame,
      message: `In the nest "${name}", in its own time: ${warning.message}`,
    }))
  })
  return [...ownWarnings(layout.timing, fps, frameOf, last), ...inNests]
}
