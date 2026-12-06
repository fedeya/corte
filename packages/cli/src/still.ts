import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Still from "@corte/core/internal/still"
import { again, flagValue, Hinted } from "./terminal/report.ts"

// A still written to a file: its format from the file's extension, and the facts of what was written.

/** `--quality` given for a PNG, which loses nothing and so has none. */
class LosslessError extends Schema.TaggedError<LosslessError>("corte/cli/LosslessError")("LosslessError", {
  output: Schema.String,
}) {
  override get message(): string {
    return `${this.output} is a PNG, which is lossless: --quality is for .jpg and .webp`
  }
}

/** The format the output's name asks for, and the quality a lossy one is written at. */
export const stillOf = Effect.fnUntraced(function* (output: string, chosen: Option.Option<number>) {
  const format = Still.formatOf(output) ?? "png"
  if (format === "png" && Option.isSome(chosen)) {
    const typed = (yield* flagValue("--output")) ?? output
    const next = yield* again({ "--output": typed.replace(/\.png$/i, ".jpg") })
    return yield* new Hinted({ cause: new LosslessError({ output: typed }), next })
  }
  return { format, quality: Option.getOrElse(chosen, () => Still.defaultQuality) }
})

/** What the answer says of a still it wrote: its format, its size in bytes, and what it couldn't keep. */
export const stillFacts = (format: Still.Format, drawn: Still.Drawn) => ({
  format,
  bytes: drawn.bytes.length,
  warnings:
    drawn.flattened === 0
      ? []
      : [
          `${(drawn.flattened * 100).toFixed(1)}% of the picture is transparent, which a JPEG can't be: it shows black there, as an MP4 does. Write .png or .webp to keep it`,
        ],
})
