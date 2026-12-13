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

// Keep the local instant until every placement has applied its trim and rate.
const warningOf = (problem: Problem, cut: Timing, last: Moment.Moment) =>
  Match.valueTags(problem, {
    SoundBeforeStart: (problem) => ({
      at: Moment.zero,
      message: `"${problem.sound}" starts ${seconds(Moment.distance(problem.start, Moment.zero))} before the film: what plays before the film starts isn't heard`,
    }),
    SoundPastEnd: (problem) => ({
      at: last,
      message: `"${problem.sound}" ends ${seconds(Moment.distance(cut.end, problem.end))} past the film's end, and what's past it isn't heard: end it sooner, or let a shot run until it's done`,
    }),
    LinePastEnd: (problem) => ({
      at: last,
      message: `"${problem.voice}" says "${problem.text}" until ${seconds(Moment.distance(cut.end, problem.end))} past the film's end, and what's past it isn't heard: say it sooner, or let a shot run until it's said`,
    }),
    LinesOverlap: (problem) => ({
      at: problem.at,
      message: `"${problem.voice}" starts "${problem.second}" while still saying "${problem.first}": one voice says one line at a time, so wait for the first, or give the second another voice`,
    }),
    OverlayNeverSeen: (problem) => ({ at: problem.start, message: neverSeen(problem.key, problem.start) }),
    TempoSetInShot: (problem) => ({
      at: problem.at,
      message: `The shot "${problem.key}" changes the tempo inside it, at ${secondsAt(problem.at)}, but its length was worked out before, at the tempo then: set the tempo before the shot, then give it { length: yield* Tempo.bars(n) }`,
    }),
    ChangeChangesNothing: (problem) => ({
      at: problem.at,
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
        at,
        message: `The mute on ${describeTarget(target)} from ${secondsAt(start)} lifts at ${secondsAt(at)}. ${source._tag} #${source.index} "${name}" may return for ${seconds(Moment.distance(at, until))}, until ${secondsAt(until)}. ${how}, or set a release to bring it back gradually`,
      }
    },
    ListensToUnusedStrip: ({ at, target, inNest }) => ({
      at,
      message: `Mix.listen on ${describeTarget(target)} hears nothing: ${
        inNest
          ? "it is used inside a Film.nest. Listen there, or listen to the clip returned by Footage.play"
          : target._tag === "Group"
            ? "nothing goes through it here. Route a sound or line through this group, or leave the listening out"
            : "it says no line here. Listen to a voice that speaks, or leave it out"
      }`,
    }),
    NestNeverPlaced: (problem) => ({
      at: problem.at,
      message: `The nest "${problem.nest}" is laid out but placed nowhere: no frame shows it and nothing of it is heard. Play it with Footage.play, or leave it out`,
    }),
    Refused: ({ _tag, ...refused }) => ({
      at: refused.at,
      message: `${new InvalidValueError(refused).message}. The timeline caught it and played on without it: give it a value a film keeps, or catch only what you mean to`,
    }),
  })

// Zero-length overlays are reported by layout. Positive spans can also
// disappear when both ends fall in one frame. Use the same bounds as drawing.
const ownWarnings = (timing: Timing, fps: Moment.FrameRate) => {
  const last = Moment.fromFlicksUnsafe(Math.max(0, timing.end.flicks - 1))
  const warnings = timing.problems.map((problem) => ({
    ...warningOf(problem, timing, last),
    // A stopped placement can still be fading out after the last picture.
    audio:
      problem._tag === "Refused"
        ? ["gain", "pan", "fade", "line", "voice", "group", "sound", "filter", "listening"].includes(problem.what)
        : problem._tag !== "OverlayNeverSeen" &&
          problem._tag !== "TempoSetInShot" &&
          problem._tag !== "NestNeverPlaced",
  }))
  const cut = { end: timing.end, fps, durationInFrames: framesBefore(timing.end, fps) }
  for (const overlay of timing.overlays) {
    if (!Moment.isLessThan(overlay.start, overlay.end)) continue
    const span = overlayFrames(overlay, cut)
    if (span.first === span.last) {
      warnings.push({ audio: false, at: overlay.start, message: neverSeen(overlay.key, overlay.start) })
    }
  }
  return warnings
}

// A cut keeps its own warnings. Its parent reports each only once, at the earliest
// occurrence containing it. A trimmed or unused moment has no frame in the parent.
export const warningsOf = (
  layout: Pick<FramedLayout, "timing" | "nests">,
  played: ReturnType<typeof Nests.placements>,
  fps: Moment.FrameRate,
) => {
  const last = Math.max(0, framesBefore(layout.timing.end, fps) - 1)
  const frameOf = (moment: Moment.Moment) => FrameIndex.make(Math.min(last, Math.max(0, Moment.toFrame(moment, fps))))
  const own = ownWarnings(layout.timing, fps).map(({ at, message }) => ({ frame: frameOf(at), message }))
  const nested = [...layout.nests].flatMap(([name, { timing }]) =>
    ownWarnings(timing, fps).flatMap(({ at, message, audio }) => {
      const first = played.first(name, at, audio)
      return first === undefined
        ? []
        : [{ frame: frameOf(first), message: `In the nest "${name}", in its own time: ${message}` }]
    }),
  )
  return [...own, ...nested]
}
