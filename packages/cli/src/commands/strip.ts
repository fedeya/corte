import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Assets from "@corte/core/Assets"
import type * as Film from "@corte/core/Film"
import * as Movie from "@corte/core/Movie"
import * as Png from "@corte/core/internal/png"
import * as Strip from "@corte/core/internal/strip"
import * as Answer from "../terminal/answer.ts"
import { answer, near, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering, flagValue } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Focus from "../reading/focus.ts"
import * as Played from "../reading/played.ts"
import * as Position from "../reading/position.ts"
import * as Rendered from "../reading/rendered.ts"
import { focus, namedShot, quality, sourceArgs, stillPath } from "../flags.ts"
import { stillFacts, stillOf } from "../still.ts"
import { prepare, rasterizerFor, withMeant } from "../film.ts"

const samples = Flag.Int("samples").pipe(
  Flag.withSchema(Strip.Samples),
  Flag.withDescription("Number of frames in the contact sheet"),
  Flag.withDefault(6),
)
const frameList = Flag.String("frames").pipe(
  Flag.withSchema(Position.PositionList),
  Flag.withDescription(
    "Exact frames to show, comma separated (local to --shot): frames, seconds or timecodes, 0,20,1.5s,00:00:02:10",
  ),
  Flag.optional,
)

/**
 * A rendered file's frames, as a sheet lays them out: read from the file, labeled with their
 * timecodes, or a region of each.
 */
const fromFile = Effect.fn("CLI.strip.fromFile")(function* (
  file: string,
  options: {
    readonly samples: number
    readonly frames: Option.Option<ReadonlyArray<Position.Position>>
    readonly focus: Option.Option<Focus.Focus>
  },
) {
  // A file has pixels, not views: only a region of it can be cropped.
  if (Option.isSome(options.focus) && options.focus.value._tag === "Views") {
    return yield* new Rendered.FilmFlagError({ file, flags: [`--focus ${options.focus.value.names.join(",")}`] })
  }
  const rendered = yield* Monitor.spinning(`reading ${file}`, Rendered.open(file))
  const region =
    Option.isSome(options.focus) && options.focus.value._tag === "Region" ? options.focus.value.region : undefined
  const crop = region === undefined ? undefined : yield* Focus.clamped(region, rendered)
  // Seconds and timecodes by the frame on screen then, at the file's own times.
  const shown = Option.isSome(options.frames)
    ? yield* Effect.forEach(options.frames.value, (position) => Rendered.toFrame(rendered, position))
    : Strip.spread(options.samples, rendered.frames)
  const outside = shown.find((frame) => frame >= rendered.frames)
  if (outside !== undefined) return yield* Rendered.outOfRange(outside, rendered.frames)
  // Read at the size the sheet draws them, so a 4K file isn't held whole 24 times; a small region
  // scaled up a whole number of times, as `--focus` draws a film's.
  const part = crop === undefined ? rendered : { width: crop.right - crop.left, height: crop.bottom - crop.top }
  const wide = part.width >= part.height
  const longest = Math.max(part.width, part.height)
  const size =
    crop !== undefined && longest < Strip.tile
      ? { width: part.width * Focus.scaleOf(part), height: part.height * Focus.scaleOf(part) }
      : {
          width: Math.max(2, Math.round(wide ? Strip.tile : (Strip.tile * part.width) / part.height)),
          height: Math.max(2, Math.round(wide ? (Strip.tile * part.height) / part.width : Strip.tile)),
        }
  const frames = yield* Monitor.spinning(
    `reading ${shown.length} frames`,
    Played.stills(file, shown, size, crop === undefined ? undefined : { shown: rendered, region: crop }),
  )
  // Label frames with the same default face as a film that declares none.
  const assets = yield* Assets.load({}, { width: size.width, fps: rendered.fps })
  const pictures = frames.map((rgba, index): Strip.Picture => ({
    png: Png.encode({ ...size, rgba }),
    ...size,
    label: Rendered.label(rendered, shown[index] ?? 0),
  }))
  const unlabeled =
    assets.fonts.defaultFamily === undefined
      ? [`Frames are unlabeled. ${assets.fonts.unavailable ?? "No default font is available"}`]
      : []
  return { pictures, assets, size: rendered, unlabeled }
})

export const strip = Command.make(
  "strip",
  {
    ...sourceArgs,
    film: Argument.File("film", { mustExist: true }).pipe(
      Argument.withDescription(
        "Local TypeScript module exporting a film as default, or a rendered video (.mp4, .mov, .webm, .mkv or .gif) to lay out its frames",
      ),
    ),
    shot: namedShot,
    samples,
    frames: frameList,
    focus,
    output: stillPath,
    quality,
  },
  Effect.fn("CLI.strip")(
    function* ({ film, input, nest, shot: named, samples, frames, focus, output, quality }) {
      const still = yield* stillOf(output, quality)
      const file = yield* near(film)
      const { drawn, warnings } = Rendered.isRendered(film)
        ? yield* Effect.gen(function* () {
            yield* Rendered.filmOnly(file, { "--input": input, "--nest": nest, "--shot": named })
            const read = yield* fromFile(film, { samples, frames, focus })
            const drawn = yield* Monitor.spinning(
              "drawing the contact sheet",
              Strip.lay(read.pictures, { output, quality: still.quality, assets: read.assets }).pipe(
                Effect.provide(rasterizerFor(read.size)),
              ),
            )
            return { drawn, warnings: read.unlabeled }
          })
        : yield* Effect.gen(function* () {
            const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(film, input, nest))
            const shown = Option.isSome(frames)
              ? yield* Effect.forEach(frames.value, (position) => Position.toFrame(position, prepared.video.fps))
              : undefined
            // The frame past its shot, given as the one it likely meant; the others as they were.
            const meantInList = withMeant(({ frame, meant }) =>
              Effect.map(flagValue("--frames"), (list = "") => ({
                "--frames": list
                  .split(",")
                  .map((position, index) => (shown?.[index] === frame ? String(meant) : position))
                  .join(","),
              })),
            )
            // Each frame cropped as --focus asks: round the views where that frame has them.
            const picturing = Option.isNone(focus)
              ? undefined
              : (frame: Film.FrameIndex) =>
                  Effect.flatMap(Movie.inspect(prepared, frame), ({ scene, views }) =>
                    Focus.focus(scene, Focus.placed(views), focus.value, frame),
                  ).pipe(Effect.map(({ picture }) => picture))
            const drawn = yield* Monitor.spinning(
              "drawing the contact sheet",
              Strip.write(
                prepared,
                { output, samples, shot: Option.getOrUndefined(named), frames: shown, quality: still.quality },
                picturing,
              ).pipe(
                meantInList,
                Effect.provide(
                  rasterizerFor(Option.isNone(focus) ? prepared.video : Focus.drawnAtMost(prepared.video)),
                ),
              ),
            )
            const none: ReadonlyArray<string> = []
            return { drawn, warnings: none }
          })
      const facts = stillFacts(still.format, drawn)
      const all = [...warnings, ...facts.warnings]
      yield* answer(
        { output, ...facts, warnings: all },
        [`Wrote ${output}`, ...all.map((warning) => `Warning: ${warning}`)],
        Effect.gen(function* () {
          const shown = yield* Effect.option(drawn.preview)
          const sheet = Option.getOrUndefined(Option.flatMap(shown, Answer.picture))
          const card: Cards.Shown = {
            _tag: "Strip",
            file,
            ...(sheet === undefined ? {} : { picture: sheet }),
            written: yield* written(output),
            warnings: all,
          }
          return card
        }),
      )
    },
    (effect) => effect.pipe(Effect.scoped, answering),
  ),
).pipe(
  Command.withDescription(
    "Render a labeled contact sheet of a film, or of a rendered video's frames with their timecodes: PNG, JPEG or WebP, by the output's extension",
  ),
  Command.withExamples([
    { command: "corte strip Film.ts --output out/sheet.png", description: "Six frames across the film" },
    {
      command: "corte strip Film.ts --shot chase --frames 0,12,24,36 --output out/chase.png",
      description: "Chosen frames of one shot",
    },
    {
      command: "corte strip Film.ts --shot chase --focus Hand --output out/hand.png",
      description: "A hand up close across a shot, wherever it is on each frame",
    },
    {
      command: "corte strip out/film.mp4 --samples 24 --output out/film-sheet.png",
      description: "24 frames across a rendered video, each labeled with its timecode",
    },
    {
      command: "corte strip out/film.mp4 --focus 560x420+0+340 --output out/screen.png",
      description: "The same 560 by 420 pixels of a rendered video, from x 0 and y 340, across it",
    },
  ]),
)
