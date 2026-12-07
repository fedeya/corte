import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Scenes from "@corte/core/internal/scenes"
import * as Output from "@corte/core/internal/output"
import * as Rasterizer from "@corte/core/Rasterizer"
import * as Layout from "@corte/core/internal/layout"
import * as Svg from "@corte/core/internal/svg"
import * as Still from "@corte/core/internal/still"
import * as Focus from "../reading/focus.ts"
import * as Grid from "../reading/grid.ts"
import { answer, near, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Position from "../reading/position.ts"
import * as CliMeasure from "../measure.ts"
import { at, backend, namedScene, quality, sourceArgs, stillPath } from "../flags.ts"
import { stillFacts, stillOf } from "../still.ts"
import { meantAt, prepare, rasterizer } from "../film.ts"

const focusViews = Flag.String("focus").pipe(
  Flag.withDescription(
    "Crop round the views named, comma separated (Hand,Hose), wherever they are on the frame, scaled up when small",
  ),
  Flag.optional,
)

const grid = Flag.Boolean("grid").pipe(
  Flag.withDescription(
    "Draw the frame's coordinates over it: a line every round number of pixels, with its number, to place things by numbers. With --focus, the frame's coordinates over the crop",
  ),
  Flag.withDefault(false),
)

const measure = Flag.Boolean("measure").pipe(
  Flag.withDescription(
    "Also build and draw the frame again, warm, three times, and say what the middle run took and what drawing it was made of: to compare a slow frame before and after a change",
  ),
  Flag.withDefault(false),
)

export const frame = Command.make(
  "frame",
  { ...sourceArgs, at, scene: namedScene, focus: focusViews, grid, output: stillPath, quality, backend, measure },
  Effect.fn("CLI.frame")(
    function* ({ composition, input, nest, at, output, scene, focus, grid, quality, measure }) {
      const still = yield* stillOf(output, quality)
      const file = yield* near(composition)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const { fps } = prepared.video
      const selected = Option.isSome(scene) ? yield* Scenes.findScene(prepared, scene.value) : undefined
      const index = yield* Scenes.globalFrame(selected, yield* Position.toFrame(at, fps))
      const whole = yield* prepared.sceneAt(index)
      // Where each view landed, after every transform, in the frame's pixels.
      const views = Focus.placed(Svg.layout(whole, prepared.assets.fonts, Layout.sizesOf(prepared.assets)))
      const names = Option.isSome(focus) ? focus.value.split(",").map((name) => name.trim()) : []
      const focused = names.length === 0 ? undefined : yield* Focus.focus(whole, views, names, index)
      const shown = focused?.picture ?? whole
      // The frame's coordinates over what it shows: the crop's, with --focus.
      const gridded = grid
        ? Grid.over(
            shown,
            focused?.crop ?? { left: 0, top: 0, right: whole.width, bottom: whole.height },
            focused?.scale ?? 1,
          )
        : undefined
      const picture = gridded?.picture ?? shown
      const canvas = yield* (yield* Rasterizer.Rasterizer).prepare(prepared.assets)
      const drawn = yield* Monitor.spinning(
        `drawing frame ${index}`,
        Still.draw(canvas, picture, still.format, still.quality).pipe(
          Effect.catchTag(["OutOfReachError", "TextWithoutFontError", "FrameLayoutError"], (error) =>
            Effect.fail(error.inFrame(index)),
          ),
        ),
      )
      const took = measure
        ? yield* Monitor.spinning(`measuring frame ${index}`, CliMeasure.frameAlone(prepared, canvas, index))
        : undefined
      const fs = yield* FileSystem.FileSystem
      yield* Output.publish(output, (path) => fs.writeFile(path, drawn.bytes))
      const { crop, scale } = focused ?? {}
      const { width, height } = picture
      const facts = stillFacts(still.format, drawn)
      yield* answer(
        {
          output,
          ...facts,
          frame: index,
          time: index / fps,
          width,
          height,
          views,
          ...(crop === undefined ? {} : { focus: { views: names, crop, scale } }),
          ...(gridded === undefined ? {} : { grid: { step: gridded.step } }),
          ...(took === undefined
            ? {}
            : {
                measure: {
                  sceneMs: Number(took.sceneMs.toFixed(1)),
                  rasterMs: Number(took.rasterMs.toFixed(1)),
                  parts: took.parts
                    .filter((part) => part.ms >= 0.1)
                    .map((part) => ({ ...part, ms: Number(part.ms.toFixed(1)) })),
                  runs: took.runs,
                },
              }),
        },
        [
          `${output} · ${Position.describe(index, fps)} · ${width}×${height}`,
          ...(crop === undefined
            ? []
            : [
                `${names.join(", ")}: [${crop.left}, ${crop.top}]–[${crop.right}, ${crop.bottom}] of the frame, ${scale}×`,
              ]),
          ...(gridded === undefined ? [] : [`A line every ${gridded.step} px of the frame`]),
          ...(took === undefined
            ? []
            : [
                `Took scene ${took.sceneMs.toFixed(1)}ms + raster ${took.rasterMs.toFixed(1)}ms, warm, the middle of ${took.runs}${
                  took.parts.length === 0
                    ? ""
                    : ` (${took.parts
                        .filter((part) => part.ms >= 0.1)
                        .map(
                          (part) =>
                            `${part.kind}${part.name === undefined ? "" : ` ${part.name}`} ${part.ms.toFixed(1)}ms`,
                        )
                        .join(" · ")})`
                }`,
              ]),
          ...facts.warnings.map((warning) => `Warning: ${warning}`),
        ],
        Effect.gen(function* () {
          const shot = prepared.scenes.find(
            ({ startFrame, durationInFrames }) => index >= startFrame && index < startFrame + durationInFrames,
          )
          // The file as written, decoded: a card without it if it can't be.
          const shown = yield* Effect.option(drawn.preview)
          const card: Cards.Shown = {
            _tag: "Frame",
            file,
            ...(shot === undefined ? {} : { shot: shot.name }),
            ...(Option.isSome(shown) ? { picture: { png: shown.value, width, height } } : {}),
            frame: index,
            fps,
            width,
            height,
            written: yield* written(output),
            warnings: facts.warnings,
            ...(took === undefined ? {} : { measure: took }),
          }
          return card
        }),
      )
    },
    (effect, { backend }) => effect.pipe(Effect.provide(rasterizer(backend)), Effect.scoped, meantAt, answering),
  ),
).pipe(
  Command.withDescription("Render a single frame to a picture: PNG, JPEG or WebP, by the output's extension"),
  Command.withExamples([
    { command: "corte frame Film.ts --at 90 --output out/frame.png", description: "Frame 90 of the film" },
    { command: "corte frame Film.ts --at 1.6s --output out/thud.png", description: "The frame 1.6 seconds in" },
    {
      command: "corte frame Film.ts --at 2812 --output out/slow.png --measure --json",
      description: "What a slow frame takes to build and draw, and its parts",
    },
    {
      command: "corte frame Film.ts --scene title --at 0 --output out/title.png --json",
      description: "The first frame of the shot named title, and where each view landed on it",
    },
    {
      command: "corte frame Film.ts --at 3.05s --focus Hand,Hose --output out/hand.png",
      description: "Where the arm meets its glove, up close",
    },
    {
      command: "corte frame Film.ts --at 3.05s --focus Hand --grid --output out/hand.png",
      description: "The hand up close, with the frame's coordinates over it, to place a glove on its wrist",
    },
    {
      command: "corte frame Card.ts --at 0 --output public/og.jpg --quality 80",
      description: "A still for a page, as a JPEG a fraction of the PNG's size",
    },
  ]),
)
