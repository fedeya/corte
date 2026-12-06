import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Schema from "effect/Schema"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Captions from "@corte/core/Captions"
import * as Output from "@corte/core/internal/output"
import { answer, near, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import { sourceArgs } from "../flags.ts"
import { prepare } from "../film.ts"

export const captions = Command.make(
  "captions",
  {
    ...sourceArgs,
    output: Flag.File("output").pipe(
      Flag.withSchema(Schema.String.check(Schema.isPattern(/\.(srt|vtt)$/i))),
      Flag.withDescription("Path for the subtitles: .srt or .vtt"),
    ),
  },
  Effect.fn("CLI.captions")(
    function* ({ composition, input, nest, output }) {
      const file = yield* near(composition)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const fs = yield* FileSystem.FileSystem
      // The same cues the film burns in, lingering as long.
      const cues = prepared.captions
      const { fps } = prepared.video
      const text = /\.vtt$/i.test(output) ? Captions.toVtt(cues, fps) : Captions.toSrt(cues, fps)
      yield* Output.publish(output, (temporary) => fs.writeFileString(temporary, text))
      const note =
        prepared.layout === undefined
          ? "It's drawn frame by frame, so it has none: captions come from the lines a film's voices say"
          : undefined
      yield* answer(
        { output, captions: cues.length },
        [`Wrote ${output} · ${cues.length} captions`, ...(note === undefined ? [] : [note])],
        Effect.gen(function* () {
          const card: Cards.Shown = {
            _tag: "Captions",
            file,
            fps,
            cues,
            ...(note === undefined ? {} : { note }),
            written: yield* written(output),
          }
          return card
        }),
      )
    },
    Effect.scoped,
    answering,
  ),
).pipe(Command.withDescription("Export a film's captions, from the lines its voices say, as SRT or VTT"))
