import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Match from "effect/Match"
import * as Command from "effect/cli/Command"
import type * as Film from "@corte/core/Film"
import type * as Easing from "@corte/core/Easing"
import type * as Mix from "@corte/core/Mix"
import * as FilmSound from "@corte/core/internal/film-sound"
import * as Rate from "@corte/core/internal/rate"
import * as Shots from "@corte/core/internal/shots"
import * as Moment from "@corte/core/Moment"
import { answer, near } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import { sourceArgs } from "../flags.ts"
import { prepare, withRatio } from "../film.ts"

// A sound or line in the timeline: the frames it spans, and its seconds.
interface Scheduled {
  readonly startFrame: number
  readonly endFrame: number
  readonly startSeconds: number
  readonly endSeconds: number
  readonly role: Mix.Role
  /** The group it goes through, by name, which it goes out as the role of. */
  readonly group?: string
  readonly speaker?: string
  readonly caption?: string
  /** What its voice was given to say, when a pronounced word made it other than what's written. */
  readonly said?: string
  readonly pronounced?: Film.Spoken["pronounced"]
  /** Playback speed relative to the original voice recording. */
  readonly playbackSpeed?: number
  readonly source: string
  /** The nest placements it comes through, as `intro #0 / phone #1`, when it's a nest's. */
  readonly nest?: string
}

// What a change acts on, as `corte timeline` lists it: a role, the master, a group or a voice.
const targetLabel = (target: Film.Change["target"]) =>
  typeof target === "string" ? target : target._tag === "Group" ? `group ${target.name}` : `voice ${target.voice}`

// Seconds to the microsecond, as a timeline gives them, and a span of them as text.
const interval = (start: number, end: number) => `${start.toFixed(3)}–${end.toFixed(3)} s`
const secondsOf = (moment: Moment.Moment) => Number(Moment.toSeconds(moment).toFixed(6))

// Source intervals in film time, including placements through nests. Only the processed
// mix can tell us about audibility, including tails after an input ends.
const filmAudio = (layout: Pick<Film.Layout, "timing" | "nests">, video: Film.Spec): ReadonlyArray<Scheduled> => {
  const scheduled: ReadonlyArray<Scheduled> = FilmSound.inputs(layout).map(({ placed, start, end, role, nest }) => ({
    role,
    ...(nest === undefined ? {} : { nest }),
    ...(placed.group === undefined ? {} : { group: placed.group }),
    ...("sound" in placed
      ? { source: placed.sound }
      : {
          source: placed.voice,
          caption: placed.caption ?? placed.text,
          ...(placed.pronounced === undefined ? {} : { pronounced: placed.pronounced }),
          ...(placed.said === undefined ? {} : { said: placed.said }),
          ...(placed.playbackSpeed === undefined ? {} : { playbackSpeed: placed.playbackSpeed }),
          ...(placed.speaker === undefined ? {} : { speaker: placed.speaker }),
        }),
    startFrame: Math.max(0, Moment.toFrame(start, video.fps)),
    endFrame: Math.min(video.durationInFrames, Shots.framesBefore(end, video.fps)),
    startSeconds: secondsOf(start),
    endSeconds: secondsOf(end),
  }))
  return scheduled.filter(({ startFrame, endFrame }) => startFrame < endFrame)
}

// A recording assigned the dialogue role has a source but may have no caption.
type Dialogue = Pick<Scheduled, "source" | "speaker" | "caption">

// Seconds span the exact gap. Frame indices include only the complete frames inside it.
interface DialogueGap {
  readonly startFrame: number
  readonly endFrame: number
  readonly startSeconds: number
  readonly endSeconds: number
  readonly frames: number
  readonly seconds: number
  readonly after: Dialogue
  readonly before: Dialogue
  readonly sources: ReadonlyArray<{ readonly role: Mix.Role; readonly source: string }>
}

const dialogue = ({ source, speaker, caption }: Scheduled): Dialogue => ({
  source,
  ...(speaker === undefined ? {} : { speaker }),
  ...(caption === undefined ? {} : { caption }),
})

// Merge overlaps. Leading and trailing space have dialogue on only one side.
const dialogueGapsOf = (scheduled: ReadonlyArray<Scheduled>): ReadonlyArray<DialogueGap> => {
  const lines = scheduled
    .filter(({ role }) => role === "dialogue")
    .sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds)
  const others = scheduled.filter(({ role }) => role !== "dialogue")
  const gaps: Array<DialogueGap> = []
  let [talking] = lines
  for (const line of lines.slice(1)) {
    if (talking === undefined) break
    if (line.startFrame > talking.endFrame) {
      const start = talking.endSeconds
      const end = line.startSeconds
      gaps.push({
        startFrame: talking.endFrame,
        endFrame: line.startFrame,
        startSeconds: start,
        endSeconds: end,
        frames: line.startFrame - talking.endFrame,
        seconds: Number((end - start).toFixed(6)),
        after: dialogue(talking),
        before: dialogue(line),
        sources: [
          ...new Map(
            others.flatMap(({ role, source, startSeconds, endSeconds }) =>
              startSeconds < end && endSeconds > start ? [[`${role} ${source}`, { role, source }] as const] : [],
            ),
          ).values(),
        ],
      })
    }
    // The line that ends last is the one the next gap starts after.
    if (line.endSeconds >= talking.endSeconds) talking = line
  }
  return gaps
}

const describeGap = ({ frames, sources }: DialogueGap) =>
  `${frames} ${frames === 1 ? "frame" : "frames"} without dialogue clips` +
  (sources.length === 0
    ? ", no other clips scheduled"
    : `, scheduled sources: ${sources.map(({ role, source }) => `${role} ${source}`).join(", ")}`)

// What a change sets, in numbers, for whoever reads the timeline as JSON: a fade's or a pan's value
// and its ramps, in seconds; an insert's filters, by name.
const settingsOf = (change: Film.Change) => {
  if (change._tag !== "Insert") {
    return {
      to: change.to,
      overSeconds: Duration.toSeconds(change.over),
      ...(change.easing === undefined ? {} : { easing: change.easing }),
      releaseSeconds: Duration.toSeconds(change.release.over),
      ...(change.release.easing === undefined ? {} : { releaseEasing: change.release.easing }),
    }
  }
  const filters = change.filters.map(({ _tag }) => _tag.toLowerCase())
  const sidechains = change.filters.flatMap((filter, index) => {
    if (filter._tag !== "Sidechain") return []
    return [
      {
        index,
        source: targetLabel(filter.sidechain),
        threshold: filter.threshold,
        ratio: filter.ratio,
        knee: filter.knee,
        attackSeconds: Duration.toSeconds(filter.attack),
        releaseSeconds: Duration.toSeconds(filter.release),
      },
    ]
  })
  return sidechains.length === 0 ? { filters } : { filters, sidechains }
}

const describeEasing = (easing: Easing.Easing | undefined) => {
  switch (easing?._tag) {
    case "Preset":
      return ` (${easing.name})`
    case "CubicBezier":
      return ` (Bézier ${easing.x1}, ${easing.y1}, ${easing.x2}, ${easing.y2})`
    case "Steps":
      return ` (steps(${easing.count}))`
    case "Spring":
      return ` (spring past by ${easing.overshoot})`
    case "Piecewise":
      return ` (curve with ${easing.points.length} points)`
    case undefined:
      return ""
  }
}

// A change made to the mix, as `corte timeline` lists it: what it does, and how it gets there and back.
const describeChange = (change: Film.Change) => {
  const length = (duration: Duration.Duration) => `${Number(Duration.toSeconds(duration).toFixed(3))} s`
  if (change._tag === "Insert") {
    return change.filters.length === 0
      ? "insert nothing"
      : `insert ${change.filters.map((f) => (f._tag === "Sidechain" ? `compress from ${targetLabel(f.sidechain)}` : f._tag.toLowerCase())).join(", ")}`
  }
  const over = Duration.isZero(change.over) ? "" : ` over ${length(change.over)}${describeEasing(change.easing)}`
  const back = Duration.isZero(change.release.over)
    ? ""
    : `, back over ${length(change.release.over)}${describeEasing(change.release.easing)}`
  return `${change._tag === "Fade" ? "fade" : "pan"} to ${change.to}${over}${back}`
}

// The length a shot was given, in seconds; how far past it a shot of at least that length ran; and
// how much short of it a shot was cut, by a race or a timeout.
interface GivenLength {
  readonly holds: "exactly" | "atLeast"
  readonly seconds: number
  readonly overSeconds?: number
  readonly shortSeconds?: number
}

const lengthOf = (length: Film.ShotLength, start: Moment.Moment, end: Moment.Moment): GivenLength => {
  const seconds = Number(Duration.toSeconds(length.duration).toFixed(6))
  const ran = Number((Duration.toSeconds(Moment.distance(start, end)) - seconds).toFixed(6))
  const holds = length._tag === "Exactly" ? "exactly" : "atLeast"
  if (ran < 0) return { holds, seconds, shortSeconds: -ran }
  return holds === "atLeast" && ran > 0 ? { holds, seconds, overSeconds: ran } : { holds, seconds }
}

const describeLength = ({ holds, seconds, overSeconds, shortSeconds }: GivenLength) =>
  (holds === "exactly" ? `exactly ${seconds.toFixed(3)} s` : `at least ${seconds.toFixed(3)} s`) +
  (overSeconds === undefined ? "" : `, ran ${overSeconds.toFixed(3)} s over`) +
  (shortSeconds === undefined ? "" : `, cut ${shortSeconds.toFixed(3)} s short`)

export const timeline = Command.make(
  "timeline",
  { ...sourceArgs },
  Effect.fn("CLI.timeline")(
    function* ({ film, input, nest }) {
      const file = yield* near(film)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(film, input, nest))
      const { video } = prepared
      const { timing } = prepared.layout
      // Every shot with its frames, its seconds and the length it was given.
      const shots = prepared.shots.map((shot) => {
        const { key, view, start, end, startFrame, durationInFrames, transition, length } = shot
        return {
          key,
          view,
          startFrame,
          endFrame: Shots.endFrame(shot),
          durationInFrames,
          ...(transition === undefined || transition.durationInFrames === 0
            ? {}
            : {
                transition: {
                  name: transition.name,
                  startFrame: transition.startFrame,
                  durationInFrames: transition.durationInFrames,
                },
              }),
          startSeconds: secondsOf(start),
          endSeconds: secondsOf(end),
          ...(length === undefined ? {} : { length: lengthOf(length, start, end) }),
        }
      })
      // Every overlay, in the order they started, with the frames it's on, as the film draws it, and the
      // shot it's part of.
      const overlays = timing.overlays.map(({ key, view, start, end, shot }) => {
        const { first, last } = Shots.overlayFrames({ start, end }, { end: timing.end, ...video })
        return {
          key,
          view,
          ...(shot === undefined ? {} : { shot }),
          startFrame: first,
          endFrame: last,
          startSeconds: secondsOf(start),
          endSeconds: secondsOf(end),
        }
      })
      // Every scheduled sound and line, at the length of its input.
      const sounds = filmAudio(prepared.layout, video)
      const dialogueGaps = dialogueGapsOf(sounds)
      // The changes made to the mix, by where they start, with the frames each lasts and what it sets.
      const changes = [...timing.changes]
        .sort((a, b) => a.start.flicks - b.start.flicks)
        .map((change) => ({
          target: change.target,
          change: change._tag,
          startFrame: Math.max(0, Moment.toFrame(change.start, video.fps)),
          endFrame: Math.min(video.durationInFrames, Shots.framesBefore(change.end, video.fps)),
          startSeconds: secondsOf(change.start),
          endSeconds: secondsOf(change.end),
          does: describeChange(change),
          ...settingsOf(change),
        }))
      const stops = new Map<string, { group: string; frame: number; seconds: number }>()
      for (const { group, groupStop } of [...timing.sounds, ...timing.lines]) {
        if (group === undefined || groupStop === undefined) continue
        const { at } = groupStop
        stops.set(`${at.flicks}:${group}`, { group, frame: Moment.toFrame(at, video.fps), seconds: secondsOf(at) })
      }
      const groupStops = [...stops.values()].sort((a, b) => a.seconds - b.seconds)
      // The column a change's target takes: as wide as the widest, a role's at least.
      const targetWidth = changes.reduce((widest, change) => Math.max(widest, targetLabel(change.target).length), 8)
      // The groups and voices its sounds and lines go through, each with its own place in the mix.
      const strips = (timing.strips ?? []).map((strip) => ({
        ...Match.valueTags(strip, {
          Group: ({ name, role }) => ({ kind: "group" as const, name, role }),
          Voice: ({ voice }) => ({ kind: "voice" as const, name: voice }),
        }),
        gain: strip.gain,
        pan: strip.pan,
        filters: strip.filters.map(({ _tag }) => _tag.toLowerCase()),
      }))
      // The nests it lays out, each a cut of its own that `--nest` works on.
      const nests = Shots.nestsOf(prepared).map(([name, nested]) => ({
        name,
        width: nested.video.width,
        height: nested.video.height,
        durationInFrames: nested.video.durationInFrames,
        seconds: Number((nested.video.durationInFrames / nested.video.fps).toFixed(3)),
        shots: nested.shots.map((shot) => shot.key),
      }))
      // What the film likely gets wrong.
      const warnings = prepared.warnings
      const lines = [
        `${video.durationInFrames} frames · ${Rate.format(video.fps)}`,
        ...shots.map(
          (shot) =>
            shot.key +
            (shot.view === shot.key ? "" : ` (${shot.view})`) +
            ` · [${shot.startFrame}, ${shot.endFrame}) · ${shot.durationInFrames} frames` +
            ` · ${interval(shot.startSeconds, shot.endSeconds)}` +
            (shot.length === undefined ? "" : ` · ${describeLength(shot.length)}`) +
            (shot.transition === undefined
              ? ""
              : ` · ${shot.transition.name} over [${shot.transition.startFrame}, ${Shots.endFrame(shot.transition)})`),
        ),
        ...(overlays.length > 0 ? ["\nOverlays"] : []),
        ...overlays.map(
          (overlay) =>
            `${`[${overlay.startFrame}, ${overlay.endFrame})`.padEnd(12)} ${interval(overlay.startSeconds, overlay.endSeconds)}  ${overlay.key}` +
            (overlay.key === overlay.view ? "" : ` (${overlay.view})`) +
            (overlay.shot === undefined ? " · over the film" : ` · in ${overlay.shot}`) +
            (overlay.startFrame === overlay.endFrame ? " · on no frame" : ""),
        ),
        ...(nests.length > 0 ? ["\nNests (--nest <name> for one's own timeline)"] : []),
        ...nests.map(
          (nest) =>
            `${nest.name} · ${nest.width}×${nest.height} · ${nest.durationInFrames} frames · ${nest.seconds.toFixed(3)} s · ${nest.shots.join(", ")}`,
        ),
        ...(sounds.length > 0 ? ["\nSounds and lines"] : []),
        // A gap after the clips that start on its frame: it starts as the line before it ends.
        ...[
          ...sounds.map((clip) => {
            const who = clip.speaker === undefined ? "" : `${clip.speaker}: `
            const through = clip.group === undefined ? "" : ` · through ${clip.group}`
            const nested = clip.nest === undefined ? "" : ` · in ${clip.nest}`
            const readings = clip.pronounced?.map(({ word, ipa, alias }) =>
              ipa === undefined ? `${word} → alias "${alias}"` : `${word} → IPA /${ipa}/`,
            )
            const said = readings?.length ? ` · ${readings.join(", ")}` : ""
            const playbackSpeed =
              clip.playbackSpeed === undefined ? "" : ` · ${clip.playbackSpeed.toFixed(2)}× playback speed, pitch kept`
            return {
              ...clip,
              kind: clip.role,
              text: `${who}${clip.caption ?? clip.source}${said}${playbackSpeed}${through}${nested}`,
            }
          }),
          ...dialogueGaps.map((gap) => ({ ...gap, kind: "gap", text: describeGap(gap) })),
        ]
          .sort((a, b) => a.startFrame - b.startFrame)
          .map(
            (row) =>
              `${`[${row.startFrame}, ${row.endFrame})`.padEnd(12)} ${interval(row.startSeconds, row.endSeconds)}  ${row.kind.padEnd(8)}  ${row.text}`,
          ),
        ...(strips.length > 0 ? ["\nGroups and voices"] : []),
        ...strips.map(
          (strip) =>
            `${`${strip.kind} ${strip.name}`}${"role" in strip ? ` · out as ${strip.role}` : ""} · gain ${strip.gain} · pan ${strip.pan}` +
            (strip.filters.length === 0 ? "" : ` · ${strip.filters.join(", ")}`),
        ),
        ...(changes.length > 0 ? ["\nChanges to the mix"] : []),
        ...changes.map(
          (change) =>
            `${`[${change.startFrame}, ${change.endFrame})`.padEnd(12)} ${interval(change.startSeconds, change.endSeconds)}  ${targetLabel(change.target).padEnd(targetWidth)}  ${change.does}`,
        ),
        ...(groupStops.length > 0 ? ["\nGroup stops"] : []),
        ...groupStops.map((stop) => `frame ${String(stop.frame).padEnd(8)} ${stop.seconds} s  group ${stop.group}`),
        ...(warnings.length > 0 ? ["\nWarnings"] : []),
        ...warnings.map(({ frame, message }) => `frame ${String(frame).padEnd(8)} ${message}`),
      ]
      // Sounds and lines by the role they're mixed in, music first, as an editor stacks its tracks.
      const roles = ["music", "dialogue", "effects", "ambience"]
      const rank = (role: string) => (roles.includes(role) ? roles.indexOf(role) : roles.length)
      const tracks = [...new Set(sounds.map(({ role }) => role))]
        .sort((a, b) => rank(a) - rank(b))
        .map((role) => ({
          role,
          clips: sounds
            .filter((clip) => clip.role === role)
            .map((clip) => ({
              startFrame: clip.startFrame,
              endFrame: clip.endFrame,
              // What's said, which a short clip has room for, not who says it.
              label: clip.caption ?? clip.source,
            })),
        }))
      yield* answer(
        {
          video: withRatio(video),
          shots,
          overlays,
          nests,
          sounds,
          dialogueGaps,
          strips,
          changes,
          groupStops,
          warnings,
        },
        lines,
        Effect.succeed<Cards.Shown>({
          _tag: "Timeline",
          file,
          frames: video.durationInFrames,
          fps: video.fps,
          shots: shots.map((shot) => ({ startFrame: shot.startFrame, endFrame: shot.endFrame, label: shot.key })),
          overlays: overlays.map((overlay) => ({
            startFrame: overlay.startFrame,
            endFrame: overlay.endFrame,
            label: overlay.key,
          })),
          tracks,
          dialogueGaps: dialogueGaps.map((gap) => ({
            startFrame: gap.startFrame,
            endFrame: gap.endFrame,
            label: `${gap.seconds.toFixed(2)}s`,
          })),
          nests: nests.map((nested) => nested.name),
          warnings,
        }),
      )
    },
    Effect.scoped,
    answering,
  ),
).pipe(
  Command.withDescription(
    "List a film's shots, overlays, sounds and lines, with the frames and seconds each spans, gaps in scheduled dialogue, and what looks wrong",
  ),
)
