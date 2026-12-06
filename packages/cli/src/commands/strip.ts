import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Strip from "@corte/core/internal/strip"
import * as Answer from "../terminal/answer.ts"
import { answer, near, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering, flagValue } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Position from "../reading/position.ts"
import { backend, namedScene, quality, sourceArgs, stillPath } from "../flags.ts"
import { stillFacts, stillOf } from "../still.ts"
import { prepare, rasterizer, withMeant } from "../film.ts"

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

export const strip = Command.make(
  "strip",
  { ...sourceArgs, scene: namedScene, samples, frames: frameList, output: stillPath, quality, backend },
  Effect.fn("CLI.strip")(
    function* ({ composition, input, nest, scene, samples, frames, output, quality }) {
      const still = yield* stillOf(output, quality)
      const file = yield* near(composition)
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
        }).pipe(meantInList),
      )
      const facts = stillFacts(still.format, drawn)
      yield* answer(
        { output, ...facts },
        [`Wrote ${output}`, ...facts.warnings.map((warning) => `Warning: ${warning}`)],
        Effect.gen(function* () {
          const shown = yield* Effect.option(drawn.preview)
          const sheet = Option.getOrUndefined(Option.flatMap(shown, Answer.picture))
          const card: Cards.Shown = {
            _tag: "Strip",
            file,
            ...(sheet === undefined ? {} : { picture: sheet }),
            written: yield* written(output),
            warnings: facts.warnings,
          }
          return card
        }),
      )
    },
    (effect, { backend }) => effect.pipe(Effect.provide(rasterizer(backend)), Effect.scoped, answering),
  ),
).pipe(
  Command.withDescription("Render a labeled contact sheet: PNG, JPEG or WebP, by the output's extension"),
  Command.withExamples([
    { command: "corte strip Film.ts --output out/sheet.png", description: "Six frames across the film" },
    {
      command: "corte strip Film.ts --scene chase --frames 0,12,24,36 --output out/chase.png",
      description: "Chosen frames of one shot",
    },
  ]),
)
