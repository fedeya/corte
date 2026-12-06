import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Command from "effect/cli/Command"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Movie from "@corte/core/Movie"
import * as Speech from "@corte/core/Speech"
import { answer, near } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering, Json } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Position from "../reading/position.ts"
import * as SpeechInstall from "@corte/core/internal/speech-install"
import { loudness, namedScene, range, sourceArgs } from "../flags.ts"
import { prepare } from "../film.ts"
import { megabytes } from "./install.ts"

// A level as a card gets it: an infinity, which a Schema number doesn't carry, by name.
const measured = (level: number): Cards.Decibels =>
  Number.isFinite(level) ? level : level > 0 ? "Infinity" : "-Infinity"

const decibels = (value: number) =>
  Number.isFinite(value) ? `${value > 0 ? "+" : ""}${value.toFixed(1)}` : value > 0 ? "clear" : "silent"

// The onsets a line of text lists before it counts the rest; --json has them all.
const onsetsShown = 16

export const listen = Command.make(
  "listen",
  { ...sourceArgs, scene: namedScene, range, loudness },
  Effect.fn("CLI.listen")(
    function* ({ composition, input, nest, scene, range, loudness }) {
      const json = yield* Json
      const file = yield* near(composition)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      // The words too, when a model that hears is installed.
      const hearing = yield* SpeechInstall.hearingInstalled
      const transcriber = yield* Effect.serviceOption(Speech.Transcriber)
      const transcribe = hearing && Option.isSome(transcriber) ? transcriber.value.transcribe : undefined
      const live = (yield* Monitor.detect).mode === "live"
      if (transcribe !== undefined && !json && !live) {
        yield* Console.error(`Listening with ${SpeechInstall.hearing.title}…`)
      }
      const span = Option.isSome(range) ? yield* Position.toSpan(range.value, prepared.video.fps) : undefined
      const heard = yield* Monitor.spinning(
        transcribe === undefined ? "listening to the mix" : `listening with ${SpeechInstall.hearing.title}`,
        Movie.listen(prepared, {
          ...(Option.isSome(scene) ? { scene: scene.value } : {}),
          ...(span === undefined ? {} : { span }),
          ...(transcribe === undefined ? {} : { transcribe }),
          loudness: Option.getOrUndefined(loudness),
        }),
      )
      const { fps } = prepared.video
      const hint =
        transcribe === undefined
          ? `To check the words too, install a model that hears: corte install hearing (${megabytes(SpeechInstall.hearing.size)})`
          : undefined
      const card = Effect.succeed<Cards.Shown>({
        _tag: "Listen",
        file,
        loudness: measured(heard.loudness),
        truePeak: measured(heard.truePeak),
        platform: MovieInternal.platformLoudness,
        ...(Option.isSome(loudness) ? { delivery: loudness.value } : {}),
        clear: MovieInternal.clearMargin,
        fps,
        ...(hint === undefined ? {} : { hint }),
        warnings: heard.warnings,
        listened: heard.listened.map((each) => ({
          id: each.id,
          ...(each.nest === undefined ? {} : { nest: each.nest }),
          quiet: measured(each.quiet),
          loud: measured(each.loud),
          onsets: each.onsets,
        })),
        lines: heard.lines.map((line) =>
          line._tag === "Recording"
            ? {
                startFrame: line.startFrame,
                margin: measured(line.margin),
                who: "",
                text: `(recording ${line.name})`,
                ...(line.transcript === undefined ? {} : { heard: line.transcript }),
              }
            : {
                startFrame: line.startFrame,
                margin: measured(line.margin),
                who: line.speaker === undefined ? "" : `${line.speaker}: `,
                text: line.text,
                ...(line.understood === undefined ? {} : { understood: line.understood }),
                ...(line.transcript !== undefined && (line.understood ?? 1) < 1 ? { heard: line.transcript } : {}),
              },
        ),
      })
      yield* answer(
        heard,
        [
          `${decibels(heard.loudness)} LUFS · true peak ${decibels(heard.truePeak)} dBTP · ${Option.isSome(loudness) ? `delivered at ${loudness.value}` : `platforms play at about ${MovieInternal.platformLoudness}`}`,
          ...(prepared.layout === undefined
            ? ["It's drawn frame by frame, so it's silent: only a film plays sounds and says lines"]
            : []),
          ...(heard.lines.length > 0
            ? [`\nVoices, in dB over what plays under them${transcribe === undefined ? "" : ", and what was heard"}`]
            : []),
          ...heard.lines.map((line) => {
            const range = `[${line.startFrame}, ${line.endFrame})`.padEnd(14)
            const margin = `${decibels(line.margin)} dB`.padStart(9)
            if (line._tag === "Recording") {
              // Its words aren't known: what was heard is all there is to read.
              const heardAs = line.transcript === undefined ? "" : `  → "${line.transcript}"`
              return `${range} ${margin}  (recording ${line.name})${heardAs}`
            }
            const mark = line.understood === undefined ? "" : line.understood >= 0.75 ? "  ✓" : "  ✗"
            const who = line.speaker === undefined ? "" : `${line.speaker}: `
            const misheard =
              line.transcript !== undefined && (line.understood ?? 1) < 1 ? `  → "${line.transcript}"` : ""
            return `${range} ${margin}${mark}  ${who}${line.text.replaceAll("\n", " / ")}${misheard}`
          }),
          ...(heard.listened.length > 0
            ? [
                "\nWhat the film listens to, in dBFS (its quiet and loud where it's heard: 10th and 90th percentile), and its onsets' frames",
              ]
            : []),
          ...heard.listened.map((each) => {
            const id = each.id.padEnd(24)
            const range = `${decibels(each.quiet)} to ${decibels(each.loud)} dB`.padEnd(18)
            const shown = each.onsets.slice(0, onsetsShown).join(" ")
            const more = each.onsets.length > onsetsShown ? ` … (${each.onsets.length})` : ""
            const onsets = each.onsets.length === 0 ? "no onsets" : `onsets ${shown}${more}`
            return `${id} ${range} ${onsets}`
          }),
          ...(heard.warnings.length > 0 ? ["\nWarnings"] : []),
          ...heard.warnings.map(
            (warning) =>
              `${`frame ${warning.frame}`.padEnd(14)} ${(warning.frame / fps).toFixed(1).padStart(6)}s  ${warning.message}`,
          ),
          ...(hint === undefined ? [] : [`\n${hint}`]),
        ],
        card,
      )
    },
    Effect.scoped,
    answering,
  ),
).pipe(
  Command.withDescription(
    "Listen to the mix: its loudness, how far each voice stands over the music, what the film listens to with Mix.listen, and, with a model that hears, the words",
  ),
)
