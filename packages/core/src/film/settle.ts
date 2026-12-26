import * as Effect from "effect/Effect"
import * as TransitionFit from "./transition-fit.ts"
import { mixProblems } from "../audio/placements.ts"
import { shotsAt } from "./cut.ts"
import { onLine } from "../time/frames.ts"
import { idleChanges } from "../audio/changes.ts"
import type { OpenShot, Recorder } from "./timeline.ts"
import {
  type Change,
  groupTarget,
  type Placed,
  type PlacedNest,
  type Spoken,
  targetKey,
  voiceTarget,
  type Problem,
  type Timing,
} from "./timing.ts"
import * as Moment from "../moment.ts"
import {
  ShotsOverlapError,
  NoPictureError,
  EmptyShotError,
  DuplicateShotError,
  DuplicateNameError,
  ShotCutShortError,
  ShotOverrunError,
  ShotFailedError,
  ShotUnfinishedError,
  NoShotsError,
  fail,
} from "./errors.ts"

// The recording closed and checked: what can't render fails, what's only likely wrong is a problem.
export const settle = Effect.fnUntraced(function* (recorder: Recorder) {
  if (recorder.clash !== undefined) {
    return yield* fail(new DuplicateNameError({ kind: recorder.clash.kind, named: recorder.clash.name }))
  }
  if (recorder.invalid !== undefined) return yield* fail(recorder.invalid)
  const keys = new Set<string>()
  for (const shot of recorder.shots) {
    if (keys.has(shot.key)) return yield* fail(new DuplicateShotError({ key: shot.key }))
    keys.add(shot.key)
    if (shot.outcome === "running") return yield* fail(new ShotUnfinishedError({ key: shot.key }))
    // A shot whose program was refused, caught outside it, fails with what was refused, not with what it left.
    const empty = shot.end === undefined || !Moment.isGreaterThan(shot.end, shot.start)
    if (shot.refused !== undefined && ((shot.needsValue && shot.value === undefined) || empty)) {
      return yield* fail(shot.refused)
    }
    if (shot.needsValue && shot.value === undefined) {
      return yield* fail(
        shot.outcome === "failed"
          ? new ShotFailedError({ key: shot.key })
          : new ShotCutShortError({ key: shot.key, at: shot.end ?? shot.start }),
      )
    }
    const overrun = overrunOf(recorder, shot)
    if (overrun !== undefined) return yield* fail(overrun)
  }
  if (recorder.shots.length === 0) return yield* fail(new NoShotsError())
  const shots = recorder.shots.map((shot) => ({ ...shot, end: shot.end ?? shot.start }))
  const ordered = [...shots].sort((a, b) => Moment.Order(a.start, b.start))
  let covered = Moment.zero
  for (const [index, shot] of ordered.entries()) {
    if (!Moment.isGreaterThan(shot.end, shot.start)) return yield* fail(new EmptyShotError({ key: shot.key }))
    if (Moment.isGreaterThan(shot.start, covered)) {
      return yield* fail(new NoPictureError({ from: covered, to: shot.start }))
    }
    const before = ordered[index - 1]
    if (before !== undefined && Moment.isGreaterThan(before.end, shot.start)) {
      return yield* fail(new ShotsOverlapError({ first: before.key, second: shot.key }))
    }
    const problem = TransitionFit.inTime(shot, ordered[index + 1], before === undefined)
    if (problem !== undefined) return yield* fail(problem)
    covered = shot.end
  }
  const end = covered
  const sounds = recorder.sounds.map((sound) => ({ ...sound, end: Moment.max(sound.start, sound.end ?? end) }))
  // A stop before a scheduled start closes the line at its start. It never plays,
  // so it has no caption, overlap, route or deadline to check.
  const lines = recorder.lines.flatMap((line) =>
    line.end !== undefined && Moment.isGreaterThan(line.end, line.start) ? [{ ...line, end: line.end }] : [],
  )
  const nests = recorder.placements.map((placed): PlacedNest => ({ ...placed }))
  // An overlay is on until it's taken off or the film ends, whichever is first; one on for no time
  // is never seen, and warned of.
  const overlays = recorder.overlays.map(({ end: stopped, ...overlay }) => ({
    ...overlay,
    end: Moment.max(overlay.start, Moment.min(stopped ?? end, end)),
  }))
  // A change lasts until it's stopped or its Scope closes, by the timing's end at the latest.
  const changes = recorder.changes.map((change): Change => ({
    ...change,
    end: Moment.max(change.start, Moment.min(change.end ?? end, end)),
  }))
  const used = new Set<string>()
  addRoutes(used, sounds, lines)
  const problems: Array<Timing["problems"][number]> = [
    ...sounds.flatMap((sound) =>
      Moment.isLessThan(sound.start, Moment.zero)
        ? [{ _tag: "SoundBeforeStart" as const, sound: sound.sound, start: sound.start }]
        : [],
    ),
    ...sounds.flatMap((sound) =>
      !sound.loop && sound.role !== "music" && sound.role !== "ambience" && Moment.isGreaterThan(sound.end, end)
        ? [{ _tag: "SoundPastEnd" as const, sound: sound.sound, end: sound.end }]
        : [],
    ),
    ...lines.flatMap((line) =>
      Moment.isGreaterThan(line.end, end)
        ? [{ _tag: "LinePastEnd" as const, voice: line.voice, text: line.text, end: line.end }]
        : [],
    ),
    ...overlaps(lines),
    ...overlays
      .filter((overlay) => !Moment.isLessThan(overlay.start, overlay.end))
      .map(({ key, start }) => ({ _tag: "OverlayNeverSeen" as const, key, start })),
    ...recorder.tempoInShots.flatMap(({ key, at }) =>
      recorder.shots.some((shot) => shot.key === key && shot.length !== undefined)
        ? [{ _tag: "TempoSetInShot" as const, key, at }]
        : [],
    ),
    // Checked once the film is laid out, as a nest may be placed inside another one laid out after it.
    ...(recorder.nest === undefined
      ? [...recorder.film.nests.values()].flatMap(({ name, at }) =>
          recorder.film.placed.has(name) ? [] : [{ _tag: "NestNeverPlaced" as const, nest: name, at }],
        )
      : []),
    ...idleChanges(changes, (target) => recorder.strips.get(targetKey(target))).map((change) => ({
      _tag: "ChangeChangesNothing" as const,
      target: change.target,
      change: change._tag,
      at: change.start,
      because: !Moment.isGreaterThan(change.end, change.start)
        ? ("lastsNoTime" as const)
        : change._tag === "Insert"
          ? ("noFilter" as const)
          : ("setsWhatIsInForce" as const),
    })),
    ...silentListenings(recorder, used),
    ...recorder.refused.flatMap(({ what, detail, at, shot }) =>
      at === undefined ? [] : [{ _tag: "Refused" as const, what, detail, at, ...(shot === undefined ? {} : { shot }) }],
    ),
  ]
  for (const change of changes) used.add(targetKey(change.target))
  const strips = [...recorder.strips].flatMap(([key, strip]) => (used.has(key) ? [strip] : []))
  const timing: Timing = {
    ...(recorder.film.requiredFps !== undefined ? { requiredFps: recorder.film.requiredFps } : {}),
    end,
    shots: shots.map(({ key, view, start, end, value, transition, length }) => {
      const shared = {
        key,
        view,
        start,
        end,
        ...(transition === undefined ? {} : { transition }),
        ...(length === undefined ? {} : { length }),
      }
      return value?._tag === "Shares"
        ? { _tag: "Shares" as const, ...shared, shares: value.shares, value: value.value }
        : { _tag: "Props" as const, ...shared, props: value?._tag === "Props" ? value.props : {} }
    }),
    overlays,
    sounds,
    lines,
    nests,
    tempo: recorder.tempo,
    changes,
    problems,
    ...(strips.length === 0 ? {} : { strips }),
    listenings: [...recorder.listenings.values()],
  }
  if (timing.requiredFps !== undefined) {
    const problem = TransitionFit.onFrames(shotsAt(timing, timing.requiredFps), timing.requiredFps)
    if (problem !== undefined) return yield* fail(problem)
  }
  problems.push(...mixProblems(timing, recorder.film.nests))
  return timing
})

// Only a cut's own sounds and lines pass through its groups and voices.
const addRoutes = (used: Set<string>, sounds: ReadonlyArray<Placed>, lines: ReadonlyArray<Spoken>) => {
  for (const placed of [...sounds, ...lines]) {
    if ("voice" in placed) used.add(targetKey(voiceTarget(placed.voice)))
    if (placed.group !== undefined) used.add(targetKey(groupTarget(placed.group)))
  }
}

const silentListenings = (recorder: Recorder, used: ReadonlySet<string>): Array<Problem> => {
  const unused = [...recorder.listenings.values()].flatMap(({ id, of }) =>
    typeof of !== "string" && (of._tag === "Voice" || of._tag === "Group") && !used.has(targetKey(of))
      ? [{ id, target: of }]
      : [],
  )
  if (unused.length === 0) return []
  const inNests = new Set<string>()
  const met = new Set<string>()
  const walk = (names: ReadonlyArray<string>) => {
    for (const name of names) {
      if (met.has(name)) continue
      met.add(name)
      const nest = recorder.film.nests.get(name)
      if (nest === undefined) continue
      addRoutes(inNests, nest.timing.sounds, nest.timing.lines)
      walk(nest.timing.nests.map((placed) => placed.nest))
    }
  }
  walk(recorder.placements.map((placed) => placed.nest))
  return unused.map(({ id, target }) => ({
    _tag: "ListensToUnusedStrip",
    id,
    target,
    inNest: inNests.has(targetKey(target)),
    at: Moment.zero,
  }))
}

// Past a moment by more than a microsecond: a beat or bar line is at its nearest flick, and a length
// in bars lands within a flick of it, so a program that ends on the line is on time.
const pastBy = (moment: Moment.Moment, due: Moment.Moment) => moment.flicks - due.flicks > onLine

// A shot of an exact length whose program ran past it, with the lines its program waited on that ended
// past it, whenever they started: a line said with { wait: false }, to ring out past the cut, isn't
// what ran over.
const overrunOf = (recorder: Recorder, shot: OpenShot) => {
  if (shot.length?._tag !== "Exactly" || shot.end === undefined) return undefined
  const due = Moment.add(shot.start, shot.length.duration)
  const end = shot.end
  if (!pastBy(end, due)) return undefined
  const lines = recorder.lines.flatMap((line) => {
    const said = line.end
    return recorder.waited.get(line) === shot && said !== undefined && pastBy(said, due)
      ? [{ voice: line.voice, text: line.text, end: said }]
      : []
  })
  return new ShotOverrunError({ key: shot.key, length: shot.length.duration, start: shot.start, end, lines })
}

// A shot of an exact length still running past it when the timeline stopped, never ending: the
// latest started of those running then.
export const neverEnds = (recorder: Recorder, at: Moment.Moment) => {
  const shot = recorder.runningAtStop.at(-1)
  if (shot?.length?._tag !== "Exactly" || !pastBy(at, Moment.add(shot.start, shot.length.duration))) return undefined
  return new ShotOverrunError({
    key: shot.key,
    length: shot.length.duration,
    start: shot.start,
    end: at,
    lines: [],
    running: true,
  })
}

// One voice says one line at a time: a line it starts before its last ends is likely a mistake.
const overlaps = (lines: ReadonlyArray<Spoken>) => {
  const last = new Map<string, Spoken>()
  const found: Array<Timing["problems"][number]> = []
  for (const line of [...lines].sort((a, b) => Moment.Order(a.start, b.start))) {
    const before = last.get(line.voice)
    if (before !== undefined && Moment.isLessThan(line.start, before.end)) {
      found.push({ _tag: "LinesOverlap", voice: line.voice, first: before.text, second: line.text, at: line.start })
    }
    if (before === undefined || Moment.isGreaterThan(line.end, before.end)) last.set(line.voice, line)
  }
  return found
}
