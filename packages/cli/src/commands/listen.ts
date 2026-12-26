import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Movie from "@corte/core/Movie"
import * as Speech from "@corte/speech/Speech"
import { decibels, measured, voiceMargin } from "../terminal/levels.ts"
import { answer, near } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering, Json } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Position from "../reading/position.ts"
import * as Rendered from "../reading/rendered.ts"
import * as SpeechInstall from "@corte/speech/internal/install"
import { loudness, namedShot, range, sourceArgs } from "../flags.ts"
import { prepare } from "../film.ts"
import { megabytes } from "./install.ts"

// The onsets a line of text lists before it counts the rest; --json has them all.
const onsetsShown = 16

const voiceLevel = (balance: Movie.Balance) => {
  switch (balance._tag) {
    case "Measured":
      return { margin: measured(balance.margin) }
    case "Silent":
      return { margin: "silent mix" as const }
    case "BelowGate":
      return { margin: "below gate" as const }
    case "Shared":
      return { margin: "shared" as const, stage: balance.stage }
  }
}

const label = (balance: Movie.Balance) => {
  switch (balance._tag) {
    case "Shared":
      return `shared (${balance.stage})`
    case "Silent":
      return "silent mix"
    case "BelowGate":
      return "below gate"
    case "Measured":
      return voiceMargin(balance.margin)
  }
}

// The words too, when a model that hears is installed.
const hearer = Effect.gen(function* () {
  const json = yield* Json
  const hearing = yield* SpeechInstall.hearingInstalled
  const transcriber = yield* Effect.serviceOption(Speech.Transcriber)
  const transcribe = hearing && Option.isSome(transcriber) ? transcriber.value.transcribe : undefined
  const live = (yield* Monitor.detect).mode === "live"
  if (transcribe !== undefined && !json && !live) {
    yield* Console.error(`Listening with ${SpeechInstall.hearing.title}…`)
  }
  const hint =
    transcribe === undefined
      ? `To check the words too, install a model that hears: corte install hearing (${megabytes(SpeechInstall.hearing.size)})`
      : undefined
  return { transcribe, hint }
})

/** A rendered file listened to: its loudness and true peak, and the words heard in it, phrase by phrase. */
const listenToFile = Effect.fn("CLI.listen.file")(function* (
  film: string,
  range: Option.Option<Parameters<typeof Position.toSpan>[0]>,
) {
  const file = yield* near(film)
  const rendered = yield* Monitor.spinning(`reading ${file}`, Rendered.open(film))
  const { transcribe, hint } = yield* hearer
  const { fps } = rendered
  const span = Option.isSome(range) ? yield* Rendered.toSpan(rendered, range.value) : undefined
  const heard = yield* Monitor.spinning(
    transcribe === undefined ? `listening to ${file}` : `listening with ${SpeechInstall.hearing.title}`,
    Rendered.listen(rendered, { span, transcribe }),
  )
  const phrases = heard.phrases ?? []
  const card = Effect.succeed<Cards.Shown>({
    _tag: "Listen",
    file,
    loudness: measured(heard.loudness),
    truePeak: measured(heard.truePeak),
    platform: MovieInternal.platformLoudness,
    clear: MovieInternal.clearMargin,
    fps,
    ...(hint === undefined ? {} : { hint }),
    warnings: heard.warnings,
    lines: [],
    listened: [],
    ...(heard.phrases === undefined
      ? {}
      : {
          phrases: phrases.map(({ startFrame, endFrame, timecode, text }) => ({
            startFrame,
            endFrame,
            timecode,
            text,
          })),
        }),
  })
  yield* answer(
    { file, fps, frames: rendered.frames, ...heard },
    [
      `${decibels(heard.loudness)} LUFS · true peak ${decibels(heard.truePeak)} dBTP · platforms play at about ${MovieInternal.platformLoudness}`,
      ...(!rendered.hasSound ? [`${file} carries no sound`] : []),
      ...(heard.phrases === undefined
        ? []
        : [
            phrases.length === 0
              ? "\nNo words heard"
              : "\nWhat was heard, phrase by phrase: from its timecode, up to its frame (not counting it)",
          ]),
      ...phrases.map((phrase) => `${phrase.timecode}  [${phrase.startFrame}, ${phrase.endFrame})  "${phrase.text}"`),
      ...(heard.warnings.length > 0 ? ["\nWarnings"] : []),
      ...heard.warnings.map(
        (warning) =>
          `${`frame ${warning.frame}`.padEnd(14)} ${Rendered.timeOf(rendered, warning.frame).toFixed(1).padStart(6)}s  ${warning.message}`,
      ),
      ...(hint === undefined ? [] : [`\n${hint}`]),
    ],
    card,
  )
})

export const listen = Command.make(
  "listen",
  {
    ...sourceArgs,
    film: Argument.File("film", { mustExist: true }).pipe(
      Argument.withDescription(
        "Local TypeScript module exporting a film as default, or a rendered video (.mp4, .mov, .webm or .mkv) to listen to as it was delivered",
      ),
    ),
    shot: namedShot,
    range,
    loudness,
  },
  Effect.fn("CLI.listen")(
    function* ({ film, input, nest, shot: named, range, loudness }) {
      if (Rendered.isRendered(film)) {
        yield* Rendered.filmOnly(yield* near(film), {
          "--input": input,
          "--nest": nest,
          "--shot": named,
          "--loudness": loudness,
        })
        return yield* listenToFile(film, range)
      }
      const file = yield* near(film)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(film, input, nest))
      const { transcribe, hint } = yield* hearer
      const span = Option.isSome(range) ? yield* Position.toSpan(range.value, prepared.video.fps) : undefined
      const heard = yield* Monitor.spinning(
        transcribe === undefined ? "listening to the mix" : `listening with ${SpeechInstall.hearing.title}`,
        Movie.listen(prepared, {
          ...(Option.isSome(named) ? { shot: named.value } : {}),
          ...(span === undefined ? {} : { span }),
          ...(transcribe === undefined ? {} : { transcribe }),
          loudness: Option.getOrUndefined(loudness),
        }),
      )
      const { fps } = prepared.video
      const sounds = heard.sounds.map(({ startFrame, endFrame, name, role, balance }) => {
        const level = balance._tag === "Measured" ? `${decibels(balance.level)} LUFS · ` : ""
        return `[${startFrame}, ${endFrame})  ${role} · ${name}  ${level}${label(balance)}`
      })
      const card = Effect.succeed<Cards.Shown>({
        _tag: "Listen",
        sounds,
        file,
        loudness: measured(heard.loudness),
        truePeak: measured(heard.truePeak),
        platform: MovieInternal.platformLoudness,
        ...(Option.isSome(loudness) && Option.isNone(named) && span === undefined ? { delivery: loudness.value } : {}),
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
                ...voiceLevel(line.balance),
                who: "",
                text: `(recording ${line.name})`,
                ...(line.transcript === undefined ? {} : { heard: line.transcript }),
              }
            : {
                startFrame: line.startFrame,
                ...voiceLevel(line.balance),
                who: line.speaker === undefined ? "" : `${line.speaker}: `,
                text: line.text,
                ...(line.understood === undefined ? {} : { understood: line.understood }),
                ...(line.misheard === undefined ? {} : { misheard: line.misheard }),
                ...(line.transcript !== undefined && (line.understood ?? 1) < 1 ? { heard: line.transcript } : {}),
              },
        ),
      })
      yield* answer(
        heard,
        [
          `${decibels(heard.loudness)} LUFS · true peak ${decibels(heard.truePeak)} dBTP · ${Option.isSome(loudness) ? `whole film target ${loudness.value} LUFS` : `platforms play at about ${MovieInternal.platformLoudness}`}`,
          ...(heard.lines.length > 0
            ? [`\nVoices, in dB over everything else${transcribe === undefined ? "" : ", and what was heard"}`]
            : []),
          ...heard.lines.map((line) => {
            const range = `[${line.startFrame}, ${line.endFrame})`.padEnd(14)
            const margin = label(line.balance).padStart(12)
            if (line._tag === "Recording") {
              // Its words aren't known: what was heard is all there is to read.
              const heardAs = line.transcript === undefined ? "" : `  → "${line.transcript}"`
              return `${range} ${margin}  (recording ${line.name})${heardAs}`
            }
            const mark = line.understood === undefined ? "" : line.understood >= 0.75 ? "  ✓" : "  ✗"
            const who = line.speaker === undefined ? "" : `${line.speaker}: `
            const words =
              line.misheard === undefined || line.misheard.length === 0
                ? ""
                : `  (not heard: ${line.misheard.join(", ")})`
            const misheard =
              line.transcript !== undefined && (line.understood ?? 1) < 1 ? `  → "${line.transcript}"${words}` : words
            return `${range} ${margin}${mark}  ${who}${line.text.replaceAll("\n", " / ")}${misheard}`
          }),
          ...(sounds.length > 0 ? ["\nSounds, in LUFS and dB over everything else", ...sounds] : []),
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
    "Listen to the mix: its loudness, each playback against everything else, what the film listens to with Mix.listen, and, with a model that hears, the words. Given a rendered video, its loudness, true peak and the words heard, phrase by phrase",
  ),
  Command.withExamples([
    { command: "corte listen Film.ts", description: "The film's mix, line by line" },
    { command: "corte listen out/film.mp4", description: "A rendered video as it was delivered, with the words heard" },
  ]),
)
