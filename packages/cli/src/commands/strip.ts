import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Assets from "@corte/core/Assets"
import * as Png from "@corte/core/internal/png"
import * as Strip from "@corte/core/internal/strip"
import * as Answer from "../terminal/answer.ts"
import { answer, near, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering, flagValue } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Played from "../reading/played.ts"
import * as Position from "../reading/position.ts"
import * as Rendered from "../reading/rendered.ts"
import { namedScene, quality, sourceArgs, stillPath } from "../flags.ts"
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
    "Exact frames to show, comma separated (local to --scene): frames, seconds or timecodes, 0,20,1.5s,00:00:02:10",
  ),
  Flag.optional,
)

/** A rendered file's frames, as a sheet lays them out: read from the file, labeled with their timecodes. */
const fromFile = Effect.fn("CLI.strip.fromFile")(function* (
  file: string,
  options: { readonly samples: number; readonly frames: Option.Option<ReadonlyArray<Position.Position>> },
) {
  const rendered = yield* Monitor.spinning(`reading ${file}`, Rendered.open(file))
  // Seconds and timecodes by the frame on screen then, at the file's own times.
  const shown = Option.isSome(options.frames)
    ? yield* Effect.forEach(options.frames.value, (position) => Rendered.toFrame(rendered, position))
    : Strip.spread(options.samples, rendered.frames)
  const outside = shown.find((frame) => frame >= rendered.frames)
  if (outside !== undefined) return yield* Rendered.outOfRange(outside, rendered.frames)
  // Read at the size the sheet draws them, so a 4K file isn't held whole 24 times.
  const wide = rendered.width >= rendered.height
  const size = {
    width: Math.max(2, Math.round(wide ? Strip.tile : (Strip.tile * rendered.width) / rendered.height)),
    height: Math.max(2, Math.round(wide ? (Strip.tile * rendered.height) / rendered.width : Strip.tile)),
  }
  const frames = yield* Monitor.spinning(`reading ${shown.length} frames`, Played.stills(file, shown, size))
  // Labeled in corte's default font, Inter, as a film that declares none is: without it, unlabeled.
  const fonts = yield* Assets.fonts({})
  const pictures = frames.map((rgba, index): Strip.Picture => ({
    png: Png.encode({ ...size, rgba }),
    ...size,
    label: Rendered.label(rendered, shown[index] ?? 0),
  }))
  const assets: Assets.Loaded = {
    ...fonts,
    images: new Map(),
    videos: new Map(),
    sounds: new Map(),
    sources: new Map(),
    filters: new Map(),
  }
  const unlabeled =
    fonts.fonts.defaultFamily === undefined
      ? ["corte's default font, Inter, couldn't be downloaded, so the frames go unlabeled: try again online"]
      : []
  return { pictures, assets, size: rendered, unlabeled }
})

export const strip = Command.make(
  "strip",
  {
    ...sourceArgs,
    composition: Argument.File("composition", { mustExist: true }).pipe(
      Argument.withDescription(
        "Local TypeScript module exporting a Composition as default, or a rendered video (.mp4, .mov, .webm, .mkv or .gif) to lay out its frames",
      ),
    ),
    scene: namedScene,
    samples,
    frames: frameList,
    output: stillPath,
    quality,
  },
  Effect.fn("CLI.strip")(
    function* ({ composition, input, nest, scene, samples, frames, output, quality }) {
      const still = yield* stillOf(output, quality)
      const file = yield* near(composition)
      const { drawn, warnings } = Rendered.isRendered(composition)
        ? yield* Effect.gen(function* () {
            yield* Rendered.filmOnly(file, { "--input": input, "--nest": nest, "--scene": scene })
            const read = yield* fromFile(composition, { samples, frames })
            const drawn = yield* Monitor.spinning(
              "drawing the contact sheet",
              Strip.lay(read.pictures, { output, quality: still.quality, assets: read.assets }).pipe(
                Effect.provide(rasterizerFor(read.size)),
              ),
            )
            return { drawn, warnings: read.unlabeled }
          })
        : yield* Effect.gen(function* () {
            const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
            const shown = Option.isSome(frames)
              ? yield* Effect.forEach(frames.value, (position) => Position.toFrame(position, prepared.video.fps))
              : undefined
            // The frame past its scene, given as the one it likely meant; the others as they were.
            const meantInList = withMeant(({ frame, meant }) =>
              Effect.map(flagValue("--frames"), (list = "") => ({
                "--frames": list
                  .split(",")
                  .map((position, index) => (shown?.[index] === frame ? String(meant) : position))
                  .join(","),
              })),
            )
            const drawn = yield* Monitor.spinning(
              "drawing the contact sheet",
              Strip.write(prepared, {
                output,
                samples,
                scene: Option.getOrUndefined(scene),
                frames: shown,
                quality: still.quality,
              }).pipe(meantInList, Effect.provide(rasterizerFor(prepared.video))),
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
      command: "corte strip Film.ts --scene chase --frames 0,12,24,36 --output out/chase.png",
      description: "Chosen frames of one shot",
    },
    {
      command: "corte strip out/film.mp4 --samples 24 --output out/film-sheet.png",
      description: "24 frames across a rendered video, each labeled with its timecode",
    },
  ]),
)
