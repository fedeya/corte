import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Output from "@corte/core/internal/output"
import * as Rate from "@corte/core/internal/rate"
import * as Still from "@corte/core/internal/still"
import * as Media from "../reading/media.ts"
import * as Played from "../reading/played.ts"
import * as RenderRecord from "../reading/render-record.ts"
import * as Position from "../reading/position.ts"
import * as Rhythm from "../reading/rhythm.ts"
import * as Chart from "../reading/rhythm-chart.ts"
import { answer, near, picture, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering, flagValue, Hinted, quoted } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import { namedShot, range, sourceArgs, stillPath } from "../flags.ts"
import { canvasFor } from "../film.ts"
import { stillFacts, stillOf } from "../still.ts"

// `corte rhythm`: a film's pacing, motion and sound over time, read from the film and its render.

/** The render isn't of the film as it is: another version of it, or another part. */
export class RenderMismatchError extends Schema.TaggedError<RenderMismatchError>("corte/cli/RenderMismatchError")(
  "RenderMismatchError",
  {
    render: Schema.String,
    film: Schema.String,
    detail: Schema.optionalKey(Schema.String),
    rendered: Schema.Int,
    /** The frames the film has where the command reads it: in the --shot or --range given, or all. */
    expected: Schema.Int,
    fps: Schema.Finite,
    /** Whether a --shot or --range was given. */
    part: Schema.Boolean,
    /** The render's own rate, when it isn't the film's. */
    renderedFps: Schema.optionalKey(Schema.Finite),
    /** Whether the render is the whole film, read here with a --shot or --range. */
    whole: Schema.optionalKey(Schema.Boolean),
  },
) {
  override get message(): string {
    if (this.detail !== undefined) return `${this.render}: ${this.detail} Render the selected edit again.`
    if (this.renderedFps !== undefined) {
      return `${this.render} runs at ${this.renderedFps} fps, and ${this.film} at ${this.fps}: render it again`
    }
    if (this.whole === true) {
      return `${this.render} is the whole of ${this.film}, ${this.rendered} frames, and the --shot or --range given covers ${this.expected}: read it without them`
    }
    const there = this.part ? " in the --shot or --range given" : ""
    return `${this.render} has ${this.rendered} frames, and ${this.film} has ${this.expected} at ${this.fps} fps${there}: it was rendered from another version of the film, or ${this.part ? "another part of it" : "a part of it"}. Render it again${this.part ? " with the same --shot or --range" : ""}`
  }
}

const render = Argument.File("render", { mustExist: true }).pipe(
  Argument.withDescription("The film's render, as corte render wrote it: an .mp4, .mov, .webm or .gif"),
)

const signed = (value: number) => `${value > 0 ? "+" : ""}${value}`
const percent = (share: number) => `${Math.round(share * 100)}%`
const decibels = (value: number) => (Number.isFinite(value) ? value.toFixed(1) : value > 0 ? "∞" : "silent")

/** An alignment as a line reads it: how many fall on the grid, against chance. */
const aligned = (title: string, alignment: Rhythm.Alignment | undefined) =>
  alignment === undefined
    ? []
    : [
        `${title} ${alignment.count}: ${percent(alignment.on)} on its frame (by chance ${percent(alignment.onByChance)}) · within a frame ${percent(alignment.within1)} (by chance ${percent(alignment.within1ByChance)}) · median offset ${signed(alignment.medianOffset)} frames`,
      ]

/** The summary: what the film's shots, motion, tempo and sound add up to. */
const summaryOf = (report: Rhythm.Report) => {
  const { shots, sound, pictureAndSound } = report
  return [
    `SHOTS ${shots.count} · average ${shots.average}s · median ${shots.median}s · variation ${shots.variation} · ${shots.shortest}–${shots.longest}s`,
    `MOTION median visual activity ${report.motion.activity} (films run 0.01, still, to 0.12, busy) · ${report.motion.hits.length} hits away from the cuts`,
    report.tempo.length === 0
      ? "TEMPO none: give the film one, Tempo.layer({ bpm }), to see its cuts and hits against the beat"
      : `TEMPO ${report.tempo.map(({ seconds, bpm, beatsPerBar }, index) => `${index === 0 ? "" : `from ${seconds.toFixed(2)}s `}${bpm} BPM, ${beatsPerBar} to a bar`).join("; ")}`,
    ...(sound === undefined
      ? ["SOUND none: the render carries no sound"]
      : [
          `SOUND ${decibels(sound.loudness)} LUFS · range ${sound.range.toFixed(1)} LU · true peak ${decibels(sound.truePeak)} dBTP · ${sound.onsets.length} onsets`,
        ]),
    ...aligned("CUTS ON BEATS", report.cutsOnBeats),
    ...aligned("HITS ON BEATS", report.hitsOnBeats),
    ...aligned("CUTS ON ONSETS", report.cutsOnOnsets),
    ...aligned("HITS ON ONSETS", report.hitsOnOnsets),
    ...(pictureAndSound === undefined
      ? []
      : [
          `PICTURE AND SOUND motion follows the onsets r ${pictureAndSound.together} (best ${pictureAndSound.best} with the picture ${signed(pictureAndSound.lag)} frames after) · loudness and motion r ${pictureAndSound.loudnessAndMotion ?? "–"}`,
        ]),
    `INTENSITY peaks in second ${report.peak} of ${Math.ceil(report.seconds)}`,
  ]
}

/** One digit a second for each measure, under a ruler of the seconds. */
const stripsOf = (report: Rhythm.Report) => {
  const count = (value: number | undefined) => (value === undefined || value === 0 ? "." : String(Math.min(9, value)))
  const each = report.each
  return [
    // Tens over the seconds that start them, and each second's last digit under: 12 is the 2 under a 1.
    ...(each.length > 10
      ? [
          {
            label: "",
            digits: each.map(({ second }) => (second % 10 === 0 ? String(Math.floor(second / 10) % 10) : " ")).join(""),
          },
        ]
      : []),
    { label: "sec", digits: each.map(({ second }) => String(second % 10)).join("") },
    { label: "motion", digits: Rhythm.digits(each.map(({ motion }) => motion)) },
    { label: "cuts", digits: each.map(({ cuts }) => count(cuts)).join("") },
    ...(report.sound === undefined
      ? []
      : [
          {
            label: "loudness",
            digits: Rhythm.digits(
              each.map(({ loudness }) => loudness ?? -70),
              -40,
              -10,
            ),
          },
          { label: "onsets", digits: each.map(({ onsets }) => count(onsets)).join("") },
        ]),
    ...(report.tempo.length === 0 ? [] : [{ label: "beats", digits: each.map(({ beats }) => count(beats)).join("") }]),
    { label: "intensity", digits: report.intensity.join("") },
  ]
}

/** A row a second: its motion, cuts, loudness and onsets, and the shot on screen, with each cut's frame. */
const rowsOf = (report: Rhythm.Report) =>
  report.each.map((second) => {
    const from = Math.round(second.second * report.fps)
    const to = Math.round((second.second + 1) * report.fps)
    const offsets = report.cutsOnBeats?.offsets
    const cuts = report.cuts
      .flatMap((cut, index) => {
        if (cut < from || cut >= to) return []
        const offset = offsets?.[index]
        return [`cut@${cut}${offset === undefined ? "" : ` (${signed(offset)}f)`}`]
      })
      .join(" ")
    const loudness = second.loudness === undefined ? "" : second.loudness.toFixed(1).padStart(6)
    const onsets = second.onsets === undefined ? "" : String(second.onsets).padStart(6)
    return `${String(second.second).padStart(3)} ${second.motion.toFixed(1).padStart(6)} ${String(second.cuts).padStart(4)} ${loudness} ${onsets}  ${second.shot} ${cuts}`.trimEnd()
  })

export const rhythm = Command.make(
  "rhythm",
  {
    ...sourceArgs,
    render,
    shot: namedShot,
    range,
    output: stillPath.pipe(
      Flag.withDescription(
        "Also draw the rhythm to this picture: the frames, the motion with the cuts, the loudness with the beats and the intensity, on one time axis",
      ),
      Flag.optional,
    ),
  },
  Effect.fn("CLI.rhythm")(
    function* ({ film, input, nest, render: movie, shot: named, range, output }) {
      const file = yield* near(film)
      const shown = yield* near(movie)
      const edit = yield* Monitor.spinning(`preparing ${file}`, RenderRecord.open(film, input, nest))
      const { prepared } = edit
      const { fps } = prepared.video
      const span = Option.isSome(range) ? yield* Position.toSpan(range.value, fps) : undefined
      const selected = yield* MovieInternal.select(prepared, { shot: Option.getOrUndefined(named), span })
      const start = selected?.startFrame ?? 0
      const frames = selected?.durationInFrames ?? prepared.video.durationInFrames

      // What the film plans over the frames the render covers.
      const { timing } = prepared.layout
      const plan = Rhythm.planFor(
        { fps, shots: prepared.shots, tempo: timing.tempo, end: timing.end.flicks },
        { start, frames },
      )

      // What came out: the render's picture, frame by frame, and its sound. A render with other
      // frames, or its frames at another rate, isn't of this film as it is, or not of this part.
      const media = yield* Media.probe(movie)
      const mismatch = (rendered: number, renderedFps: number | undefined, detail?: string) =>
        Effect.gen(function* () {
          const given = (flags: ReadonlyArray<string>) =>
            Effect.map(
              Effect.forEach(flags, (flag) =>
                Effect.map(flagValue(flag), (value) => (value === undefined ? [] : [flag, value])),
              ),
              (pairs) => pairs.flat(),
            )
          // A render of the whole film is read without the part; any other is made again, of the same
          // film, with the same input, nest, shot and range, so a whole render isn't written over
          // with a part.
          const whole =
            detail === undefined &&
            selected !== undefined &&
            renderedFps === undefined &&
            rendered === prepared.video.durationInFrames
          const next = whole
            ? ["corte", "rhythm", file, ...(yield* given(["--input", "--nest"])), shown]
            : [
                "corte",
                "render",
                file,
                ...(yield* given(["--input", "--nest", "--shot", "--range"])),
                "--output",
                shown,
              ]
          return yield* new Hinted({
            cause: new RenderMismatchError({
              render: shown,
              film: file,
              rendered,
              ...(detail === undefined ? {} : { detail }),
              expected: frames,
              fps,
              part: selected !== undefined,
              ...(renderedFps === undefined ? {} : { renderedFps }),
              ...(whole ? { whole } : {}),
            }),
            next: next.map(quoted).join(" "),
          })
        })
      // A GIF keeps time in hundredths of a second, so its rate isn't the film's to the frame; it
      // carries no sound to fall out of step with.
      const rate = media.headerRate
      if (!/\.gif$/i.test(movie) && rate !== undefined && Math.abs(rate - fps) > fps * 0.001) {
        return yield* mismatch(Math.round((media.seconds ?? 0) * rate), rate)
      }
      const size = Played.sizeOf(media.width, media.height)
      const read = yield* Monitor.spinning(`reading ${shown}`, Played.picture(movie, size, frames))
      if (read.frames !== frames) return yield* mismatch(read.frames, undefined)
      const identity = yield* RenderRecord.compare(movie, edit, start, frames)
      if (identity.status === "mismatch") return yield* mismatch(read.frames, undefined, identity.message)
      const sound = media.hasSound ? yield* Monitor.spinning(`listening to ${shown}`, Played.sound(movie)) : undefined
      const report = yield* Monitor.spinning(
        "measuring the rhythm",
        Effect.sync(() => Rhythm.report(plan, read.picture, sound)),
      )

      // The picture of it, when asked for.
      const drawn = Option.isNone(output)
        ? undefined
        : yield* Effect.gen(function* () {
            const still = yield* stillOf(output.value, Option.none())
            const thumbnailPng = yield* Played.thumbnails(movie, {
              count: Math.min(frames, Chart.thumbnailCount(media.width, media.height)),
              seconds: frames / fps,
              height: Chart.thumbnailHeight,
            })
            const thumbnails = Option.getOrUndefined(picture(thumbnailPng))
            const chart = Chart.draw({
              plan,
              report,
              motiongram: read.motiongram,
              rows: read.rows,
              thumbnails,
              labeled: prepared.assets.fonts.defaultFamily !== undefined,
            })
            const canvas = yield* canvasFor(
              {
                ...prepared.assets,
                images: new Map(chart.images.map((image) => [image.id, image])),
                videos: new Map(),
              },
              chart.frame,
            )
            const done = yield* Monitor.spinning(
              "drawing the rhythm",
              Still.draw(canvas, chart.frame, still.format, still.quality),
            )
            const fs = yield* FileSystem.FileSystem
            yield* Output.publish(output.value, (path) => fs.writeFile(path, done.bytes))
            return {
              output: yield* near(output.value),
              ...stillFacts(still.format, done),
              drawn: done,
              chart: chart.frame,
            }
          })

      const facts = `${shown} · ${report.seconds}s · ${media.width}×${media.height} at ${Rate.format(fps)} (a frame is ${Math.round(1000 / fps)} ms)`
      const summary = summaryOf(report)
      if (identity.status === "unverified") summary.unshift(`Unverified render: ${identity.message}`)
      const strips = stripsOf(report)
      const flags = report.flags.map(({ message }) => message)
      const width = Math.max(...strips.map(({ label }) => label.length)) + 2
      yield* answer(
        {
          file,
          render: shown,
          identity,
          // The film's frames the render covers: all of them, or a shot's or a range's.
          startFrame: start,
          durationInFrames: frames,
          width: media.width,
          height: media.height,
          ...report,
          ...(drawn === undefined
            ? {}
            : {
                picture: { output: drawn.output, format: drawn.format, bytes: drawn.bytes },
                warnings: drawn.warnings,
              }),
        },
        [
          `Rhythm: ${file}`,
          facts,
          ...summary,
          "\nOne digit a second (0 low, 9 high; loudness 0 is −40 LUFS or quieter, 9 is −10)",
          ...strips.map(({ label, digits }) => `${label.padEnd(width)}${digits}`),
          "\nFlags",
          ...(flags.length === 0 ? ["none"] : flags.map((flag) => `- ${flag}`)),
          "\nEach second",
          `  t motion cuts ${report.sound === undefined ? "" : "  LUFS onsets "} shot`,
          ...rowsOf(report),
          ...(drawn === undefined ? [] : [`\nThe rhythm drawn: ${drawn.output}`]),
        ],
        Effect.gen(function* () {
          const preview = drawn === undefined ? Option.none() : yield* Effect.option(drawn.drawn.preview)
          const card: Cards.Shown = {
            _tag: "Rhythm",
            file,
            facts,
            summary,
            strips,
            flags,
            ...(Option.isSome(preview) && drawn !== undefined
              ? { picture: { png: preview.value, width: drawn.chart.width, height: drawn.chart.height } }
              : {}),
            ...(drawn === undefined ? {} : { written: yield* written(drawn.output) }),
          }
          return card
        }),
      )
    },
    (effect) => effect.pipe(Effect.scoped, answering),
  ),
).pipe(
  Command.withDescription(
    "A film's rhythm from its render: shot lengths, how much the picture moves, the cuts and hits against the beats and onsets, the loudness and intensity second by second, and what to look at",
  ),
  Command.withExamples([
    { command: "corte rhythm Film.ts out/film.mp4", description: "The whole film, from its render" },
    {
      command: "corte rhythm Film.ts out/film.mp4 --output out/rhythm.png",
      description: "Also draw it: the frames, the motion with the cuts, the loudness with the beats, the intensity",
    },
    {
      command: "corte rhythm Film.ts out/chase.mp4 --shot chase",
      description: "A render of one shot, made with corte render --shot chase",
    },
  ]),
)
