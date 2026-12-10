import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Scenes from "@corte/core/internal/scenes"
import * as Output from "@corte/core/internal/output"
import * as Rasterizer from "@corte/core/Rasterizer"
import * as Layout from "@corte/core/internal/layout"
import * as Inspect from "@corte/core/internal/inspect"
import * as Still from "@corte/core/internal/still"
import * as Focus from "../reading/focus.ts"
import { answer, near, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Position from "../reading/position.ts"
import * as CliMeasure from "../measure.ts"
import { at, namedScene, quality, sourceArgs, stillPath } from "../flags.ts"
import { stillFacts, stillOf } from "../still.ts"
import { meantAt, prepare, rasterizerFor } from "../film.ts"

const focusViews = Flag.String("focus").pipe(
  Flag.withDescription(
    "Crop round the views named, comma separated (Hand,Hose), wherever they are on the frame, scaled up when small",
  ),
  Flag.optional,
)

const measure = Flag.Boolean("measure").pipe(
  Flag.withDescription(
    "Also build and draw the frame again, warm, three times, and say what the middle run took and what drawing it was made of: to compare a slow frame before and after a change",
  ),
  Flag.withDefault(false),
)

export const frame = Command.make(
  "frame",
  { ...sourceArgs, at, scene: namedScene, focus: focusViews, output: stillPath, quality, measure },
  Effect.fn("CLI.frame")(
    function* ({ composition, input, nest, at, output, scene, focus, quality, measure }) {
      const still = yield* stillOf(output, quality)
      const file = yield* near(composition)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const { fps } = prepared.video
      const selected = Option.isSome(scene) ? yield* Scenes.findScene(prepared, scene.value) : undefined
      const index = yield* Scenes.globalFrame(selected, yield* Position.toFrame(at, fps))
      const whole = yield* prepared.sceneAt(index)
      // Where each view landed, after every transform, in the frame's pixels.
      const views = Focus.placed(Inspect.layout(whole, prepared.assets.fonts, Layout.sizesOf(prepared.assets)))
      const names = Option.isSome(focus) ? focus.value.split(",").map((name) => name.trim()) : []
      const focused = names.length === 0 ? undefined : yield* Focus.focus(whole, views, names, index)
      const picture = focused?.picture ?? whole
      const rendering = yield* Layer.build(
        rasterizerFor(
          measure
            ? { width: Math.max(whole.width, picture.width), height: Math.max(whole.height, picture.height) }
            : picture,
        ),
      )
      const rasterizer = Context.get(rendering, Rasterizer.Rasterizer)
      const { info: device } = Context.get(rendering, Rasterizer.Device)
      const canvas = yield* rasterizer.prepare(prepared.assets)
      const drawn = yield* Monitor.spinning(
        `drawing frame ${index}`,
        Still.draw(canvas, picture, still.format, still.quality).pipe(
          Effect.catchTag(["TextWithoutFontError", "FrameLayoutError"], (error) => Effect.fail(error.inFrame(index))),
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
                  drawnOn: CliMeasure.drawnOn(device),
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
                CliMeasure.drawnOnLine(device),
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
    (effect) => effect.pipe(Effect.scoped, meantAt, answering),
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
      command: "corte frame Card.ts --at 0 --output public/og.jpg --quality 80",
      description: "A still for a page, as a JPEG a fraction of the PNG's size",
    },
  ]),
)
