import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Match from "effect/Match"
import * as Command from "effect/cli/Command"
import type * as Film from "@corte/core/Film"
import type * as Easing from "@corte/core/Easing"
import type * as Mix from "@corte/core/Mix"
import * as FilmSound from "@corte/core/internal/film-sound"
import * as Nests from "@corte/core/internal/nests"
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
interface Heard {
  readonly startFrame: number
  readonly endFrame: number
  readonly startSeconds: number
  readonly endSeconds: number
  readonly role: Mix.Role
  /** The group it goes through, by name, which it goes out as the role of. */
  readonly group?: string
  readonly speaker?: string
  readonly caption?: string
  readonly source: string
  /** The placements of nests it's heard through, as `intro #0 / phone #1`, when it's a nest's. */
  readonly nest?: string
}

// What a change acts on, as `corte timeline` lists it: a role, the master, a group or a voice.
const targetLabel = (target: Film.Change["target"]) =>
  typeof target === "string" ? target : target._tag === "Group" ? `group ${target.name}` : `voice ${target.voice}`

// Seconds to the microsecond, as a timeline gives them, and a span of them as text.
const interval = (start: number, end: number) => `${start.toFixed(3)}–${end.toFixed(3)} s`
const secondsOf = (moment: Moment.Moment) => Number(Moment.toSeconds(moment).toFixed(6))

// A film's sounds and lines, its nests' included where each placement plays them, exactly: from the
// frame each starts in to the first frame it's over by, and the seconds between. One the film doesn't
// play any of, wholly before or after it, stopped as it starts, or muted, isn't heard, as the
// soundtrack leaves it out; the warnings say so.
const filmAudio = (layout: Pick<Film.Layout, "timing" | "nests">, video: Film.Spec): ReadonlyArray<Heard> => {
  // Heard to its end, or past a stop as far as its fade out rings; one at no gain is placed, and
  // plays nothing.
  const heardTo = (placed: Pick<Film.Timing["sounds"][number], "end" | "ringsTo">) => placed.ringsTo ?? placed.end
  const heardAt = (placed: Pick<Film.Timing["sounds"][number], "start" | "end" | "ringsTo" | "gain">) =>
    !FilmSound.unheard(placed) && Moment.isGreaterThan(heardTo(placed), placed.start)
  const own = (timing: Film.Timing) => [
    ...timing.sounds
      .filter(heardAt)
      .map((sound) => ({
        start: sound.start,
        end: heardTo(sound),
        role: sound.role,
        ...(sound.group === undefined ? {} : { group: sound.group }),
        source: sound.sound,
      })),
    ...timing.lines
      .filter(heardAt)
      .map((line) => ({
        start: line.start,
        end: heardTo(line),
        role: "dialogue" as const,
        ...(line.group === undefined ? {} : { group: line.group }),
        ...(line.speaker === undefined ? {} : { speaker: line.speaker }),
        caption: line.caption ?? line.text,
        source: line.voice,
      })),
  ]
  const heard: ReadonlyArray<Heard> = Nests.heardIn(
    layout.timing,
    layout.nests,
    own,
    (placed) => !FilmSound.unheard(placed),
  ).map(({ start, end, cut: _, through: __, ...clip }) => ({
    ...clip,
    startFrame: Math.max(0, Moment.toFrame(start, video.fps)),
    endFrame: Math.min(video.durationInFrames, Shots.framesBefore(end, video.fps)),
    startSeconds: secondsOf(start),
    endSeconds: secondsOf(end),
  }))
  return heard.filter(({ startFrame, endFrame }) => startFrame < endFrame)
}

// A line as a silence names it: what's said, and who says it.
interface Said {
  readonly speaker?: string
  readonly caption: string
}

// A silence between two lines: the frames no line plays on, the seconds between the one before
// ending and the next starting, and what plays under it, if anything.
interface Silence {
  readonly startFrame: number
  readonly endFrame: number
  readonly startSeconds: number
  readonly endSeconds: number
  readonly frames: number
  readonly seconds: number
  readonly after: Said
  readonly before: Said
  readonly under: ReadonlyArray<{ readonly role: Mix.Role; readonly source: string }>
}

const said = (line: Heard): Said => ({
  ...(line.speaker === undefined ? {} : { speaker: line.speaker }),
  caption: line.caption ?? line.source,
})

// The silences between a film's lines, held on at least one frame: lines that overlap are one stretch
// of talk, and what's before the first line or after the last isn't between lines.
const silencesOf = (heard: ReadonlyArray<Heard>): ReadonlyArray<Silence> => {
  const lines = heard
    .filter(({ role }) => role === "dialogue")
    .sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds)
  const others = heard.filter(({ role }) => role !== "dialogue")
  const silences: Array<Silence> = []
  let [talking] = lines
  for (const line of lines.slice(1)) {
    if (talking === undefined) break
    if (line.startFrame > talking.endFrame) {
      const start = talking.endSeconds
      const end = line.startSeconds
      silences.push({
        startFrame: talking.endFrame,
        endFrame: line.startFrame,
        startSeconds: start,
        endSeconds: end,
        frames: line.startFrame - talking.endFrame,
        seconds: Number((end - start).toFixed(6)),
        after: said(talking),
        before: said(line),
        under: [
          ...new Map(
            others.flatMap(({ role, source, startSeconds, endSeconds }) =>
              startSeconds < end && endSeconds > start ? [[`${role} ${source}`, { role, source }] as const] : [],
            ),
          ).values(),
        ],
      })
    }
    // The line that ends last is the one the next silence starts after.
    if (line.endSeconds >= talking.endSeconds) talking = line
  }
  return silences
}

const describeSilence = (silence: Silence) =>
  `${silence.frames} ${silence.frames === 1 ? "frame" : "frames"} without a line` +
  (silence.under.length === 0
    ? ", nothing plays"
    : `, under ${silence.under.map(({ role, source }) => `${role} ${source}`).join(", ")}`)

// What a change sets, in numbers, for whoever reads the timeline as JSON: a fade's or a pan's value
// and its ramps, in seconds; an insert's filters, by name.
const settingsOf = (change: Film.Change) =>
  change._tag === "Insert"
    ? { filters: change.filters.map(({ _tag }) => _tag.toLowerCase()) }
    : {
        to: change.to,
        overSeconds: Duration.toSeconds(change.over),
        ...(change.easing === undefined ? {} : { easing: change.easing }),
        releaseSeconds: Duration.toSeconds(change.release.over),
        ...(change.release.easing === undefined ? {} : { releaseEasing: change.release.easing }),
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
      : `insert ${change.filters.map(({ _tag }) => _tag.toLowerCase()).join(", ")}`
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
      // Every sound and line where it plays, lines at the length they were said: the frames to cut on.
      const sounds = filmAudio(prepared.layout, video)
      // The silences between lines, the beats a shot holds, and what plays under each.
      const silences = silencesOf(sounds)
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
        // A silence after the clips that start on its frame: it starts as the line before it ends.
        ...[
          ...sounds.map((clip) => {
            const who = clip.speaker === undefined ? "" : `${clip.speaker}: `
            const through = clip.group === undefined ? "" : ` · through ${clip.group}`
            const nested = clip.nest === undefined ? "" : ` · in ${clip.nest}`
            return { ...clip, kind: clip.role, text: `${who}${clip.caption ?? clip.source}${through}${nested}` }
          }),
          ...silences.map((silence) => ({ ...silence, kind: "silence", text: describeSilence(silence) })),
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
        { video: withRatio(video), shots, overlays, nests, sounds, silences, strips, changes, groupStops, warnings },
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
          silences: silences.map((silence) => ({
            startFrame: silence.startFrame,
            endFrame: silence.endFrame,
            label: `${silence.seconds.toFixed(2)}s`,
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
    "List a film's shots, overlays, sounds and lines, with the frames and seconds each spans, the silences between lines, and what looks wrong",
  ),
)
