import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Find from "../reading/find.ts"
import * as Media from "../reading/media.ts"
import * as Reading from "@corte/core/internal/reading"
import * as Ocr from "../reading/ocr.ts"
import { answer, near } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"

// `corte find`: what is where, and when, in a picture or a video, a screen recording above all,
// whose pixels a film can't name as it names its own views, in the file's own time and pixels.

/** A region past the picture's edges. */
export class RegionOutsideError extends Schema.TaggedError<RegionOutsideError>("corte/cli/RegionOutsideError")(
  "RegionOutsideError",
  { region: Find.Box, width: Schema.Int, height: Schema.Int },
) {
  override get message(): string {
    const { left, top, right, bottom } = this.region
    return `The region ${left},${top},${right},${bottom} reaches past the picture, which is ${this.width}×${this.height}: give it inside 0,0,${this.width},${this.height}`
  }
}

/** Something to look for: a picture changes only over time. */
export class StillHasNoChangesError extends Schema.TaggedError<StillHasNoChangesError>(
  "corte/cli/StillHasNoChangesError",
)("StillHasNoChangesError", { file: Schema.String }) {
  override get message(): string {
    return `${this.file} is a picture, which doesn't change: --changes is for a video. Look for text on it with --text`
  }
}

/** What the file holds that was asked for: its changes, where the text shows. */
const look = Effect.fnUntraced(function* (
  media: Media.Media,
  region: Find.Box,
  options: { readonly changes: boolean; readonly text: string | undefined; readonly reader: Reading.Name | undefined },
) {
  // The reader first: one that isn't installed fails before a long scan.
  const reader = options.text === undefined ? undefined : yield* Ocr.chosen(options.reader)
  const scan = Media.scanOf(region)
  const scanned =
    media.kind === "image"
      ? { times: [0], steps: [{ changed: 0, box: undefined, brightness: 0 }] }
      : yield* Monitor.spinning(`scanning ${media.file}`, Media.scan(media, region))
  const changes = media.kind === "image" ? [] : Find.changesOf(scanned.steps, scanned.times, scan)
  if (options.text === undefined || reader === undefined) return { scanned, changes, text: undefined }
  // The text is read once a still run of frames, on its first: it can't appear without a change.
  const runs = media.kind === "image" ? [{ first: 0, last: 0 }] : Find.stillRuns(changes, scanned.times)
  const wanted = options.text
  const read = yield* Monitor.spinning(
    `reading ${runs.length} ${runs.length === 1 ? "frame" : "frames"} with ${reader}`,
    Ocr.read(media, region, { indices: runs.map(({ first }) => first), times: scanned.times }, wanted, reader),
  )
  const reads = runs.map((run, index) => ({ ...run, lines: read[index] ?? [] }))
  const occurrences = Find.occurrencesOf(
    reads,
    wanted,
    media.kind === "image" ? undefined : scanned.times,
    media.seconds,
  )
  return { scanned, changes, text: { wanted, reader, read: runs.length, occurrences } }
})

const regionIn = (media: Media.Media, region: Option.Option<Find.Box>) =>
  Effect.gen(function* () {
    const whole = { left: 0, top: 0, right: media.width, bottom: media.height }
    if (Option.isNone(region)) return whole
    const asked = region.value
    if (asked.left < 0 || asked.top < 0 || asked.right > media.width || asked.bottom > media.height) {
      return yield* new RegionOutsideError({ region: asked, width: media.width, height: media.height })
    }
    return asked
  })

export const find = Command.make(
  "find",
  {
    file: Argument.File("file", { mustExist: true }).pipe(Argument.withDescription("A video or a picture to look in")),
    text: Flag.String("text").pipe(
      Flag.withSchema(
        Schema.String.check(Schema.isPattern(/\S/, { message: 'Say the text to look for: --text "Allow once"' })),
      ),
      Flag.withDescription(
        "Where these words show, case, accents and spacing aside: each place, from when to when, and its box. Read after corte install reading",
      ),
      Flag.optional,
    ),
    reader: Flag.Literals("reader", Reading.Name.literals).pipe(
      Flag.withDescription(
        "Which installed reader reads --text: pp-ocrv6-medium, the most accurate, or pp-ocrv6-tiny, the fastest. Without it, the recommended one when it's installed",
      ),
      Flag.optional,
    ),
    changes: Flag.Boolean("changes").pipe(
      Flag.withDescription(
        "When the region changes: each run of changed frames, how much, where, darker or lighter after",
      ),
      Flag.withDefault(false),
    ),
    region: Flag.String("region").pipe(
      Flag.withSchema(Find.RegionText),
      Flag.withDescription(
        "Look only here: left,top,right,bottom in the video's pixels (0,0,470,1040); the whole picture without it",
      ),
      Flag.optional,
    ),
  },
  Effect.fn("CLI.find")(
    function* ({ file: target, text, reader, changes: wantChanges, region }) {
      const shownFile = yield* near(target)
      const media = yield* Media.probe(target)
      if (wantChanges && media.kind === "image") return yield* new StillHasNoChangesError({ file: shownFile })
      const looked = yield* regionIn(media, region)
      const found = yield* look(media, looked, {
        changes: wantChanges,
        text: Option.getOrUndefined(text),
        reader: Option.getOrUndefined(reader),
      })
      const rate = media.kind === "image" ? undefined : Find.rateOf(found.scanned.times, media.headerRate)
      const warnings = Find.rateWarnings(rate)
      const facts = `${shownFile} · ${media.kind}, ${media.width}×${media.height}${
        media.seconds === undefined ? "" : `, ${media.seconds.toFixed(3)} s`
      }${media.kind === "image" ? "" : `, ${found.scanned.times.length} frames`}${
        rate === undefined ? "" : ` at ${rate.frames} fps${rate.steady ? "" : ", unevenly"}`
      }`
      const changes = wantChanges ? found.changes : undefined
      const lines = [
        facts,
        ...(changes === undefined
          ? []
          : changes.length === 0
            ? ["The region never changes"]
            : changes.map((change) => Find.describeChange(change))),
        ...(found.text === undefined
          ? []
          : found.text.occurrences.length === 0
            ? [
                `"${found.text.wanted}" shows nowhere, in ${found.text.read} ${found.text.read === 1 ? "frame" : "frames"} read`,
              ]
            : found.text.occurrences.map(Find.describeOccurrence)),
        ...warnings.map((warning) => `Warning: ${warning}`),
      ]
      return yield* answer(
        {
          file: shownFile,
          kind: media.kind,
          width: media.width,
          height: media.height,
          ...(media.seconds === undefined ? {} : { seconds: media.seconds }),
          ...(media.kind === "image" ? {} : { frames: found.scanned.times.length }),
          ...(rate === undefined ? {} : { rate }),
          region: looked,
          ...(changes === undefined ? {} : { changes }),
          ...(found.text === undefined ? {} : { text: found.text }),
          warnings,
        },
        lines,
        Effect.succeed<Cards.Shown>({
          _tag: "Find",
          file: shownFile,
          facts: facts.slice(shownFile.length + 3),
          rows: [
            ...lines.slice(1, lines.length - warnings.length).map((row) => ({ mark: "done" as const, text: row })),
            ...warnings.map((warning) => ({ mark: "warn" as const, text: warning })),
          ],
        }),
      )
    },
    (effect) => effect.pipe(Effect.scoped, answering),
  ),
).pipe(
  Command.withDescription(
    "Find what is where, and when, in a video or a picture: when a region changes, where a text shows",
  ),
  Command.withExamples([
    {
      command: "corte find screen.mp4 --changes --region 0,0,470,1040",
      description: "When the sidebar of a screen recording changes, in the recording's own time",
    },
    {
      command: 'corte find screen.mp4 --text "Allow once" --json',
      description: "Each time the words show, from when to when, and their box",
    },
    { command: "corte find screen.mp4", description: "Its size, length and the rate its frames really came at" },
  ]),
)
