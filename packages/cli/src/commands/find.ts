import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Composition from "@corte/core/Composition"
import * as Rasterizer from "@corte/core/Rasterizer"
import * as Scene from "@corte/core/Scene"
import * as Layout from "@corte/core/internal/layout"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Svg from "@corte/core/internal/svg"
import * as Find from "../reading/find.ts"
import * as Media from "../reading/media.ts"
import * as Reading from "@corte/core/internal/reading"
import * as Ocr from "../reading/ocr.ts"
import * as Position from "../reading/position.ts"
import * as Seen from "../reading/seen.ts"
import * as Shapes from "../reading/shapes.ts"
import { answer, near } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import { backend, namedScene, range, sourceArgs } from "../flags.ts"
import { prepare, rasterizer } from "../film.ts"

// `corte find`: what is where, and when, in a picture or a video, a screen recording above all,
// whose pixels a film can't name as it names its own views. On a file, in the file's own time and
// pixels; through a film, `--footage`, on the film's frames, where the film draws it: found in the
// footage, placed on the film's frames by where the film draws it, and kept where the frames as
// drawn show it, so what the film draws over the footage hides it.

/** The film never draws the footage asked for where it was looked for. */
export class FootageNotShownError extends Schema.TaggedError<FootageNotShownError>("corte/cli/FootageNotShownError")(
  "FootageNotShownError",
  { footage: Schema.String, declared: Schema.Array(Schema.String), startFrame: Schema.Int, endFrame: Schema.Int },
) {
  override get message(): string {
    if (!this.declared.includes(this.footage)) {
      return `The film declares no video "${this.footage}"${
        this.declared.length === 0 ? "" : `: it declares ${this.declared.map((name) => `"${name}"`).join(", ")}`
      }. --footage takes a video's name, as Assets.video gave it`
    }
    return `No frame from ${this.startFrame} to ${this.endFrame - 1} draws the video "${this.footage}": look where a shot plays it, with --scene or --range`
  }
}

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

/** `--point` asked with something else to look for: it answers alone. */
export class PointAloneError extends Schema.TaggedError<PointAloneError>("corte/cli/PointAloneError")(
  "PointAloneError",
  { file: Schema.String },
) {
  override get message(): string {
    return `--point lists the shapes under a point of an SVG, and answers alone: leave out --text, --changes, --region and --footage, or ask for them in a run of their own`
  }
}

// A film is a TypeScript file; `.ts` and `.mts` are also a transport stream's, a recording's, so
// only `--footage` says a file is a film, and the name only words what went wrong.
const isFilm = (file: string) => /\.(?:[cm]?tsx?)$/i.test(file)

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
      ? { times: [0], steps: [{ changed: 0, box: undefined, brightness: 0 }], end: undefined }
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
  const occurrences = Find.occurrencesOf(reads, wanted, media.kind === "image" ? undefined : scanned.times, scanned.end)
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
    file: Argument.File("file", { mustExist: true }).pipe(
      Argument.withDescription(
        "A video or a picture to look in; or a film, Film.ts, to look in the footage it draws, with --footage",
      ),
    ),
    input: sourceArgs.input,
    nest: sourceArgs.nest,
    footage: Flag.String("footage").pipe(
      Flag.withDescription(
        "With a film: the video to look in, by its name, as the film draws it: answers on the film's frames, where it lands",
      ),
      Flag.optional,
    ),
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
    point: Flag.String("point").pipe(
      Flag.withSchema(Shapes.PointText),
      Flag.withDescription(
        "In an SVG: the shapes under this point, x,y in the drawing's pixels, top first, each with its fill, its box and its outline as a path, to clip or place by",
      ),
      Flag.optional,
    ),
    region: Flag.String("region").pipe(
      Flag.withSchema(Find.RegionText),
      Flag.withDescription(
        "Look only here: left,top,right,bottom in the video's pixels (0,0,470,1040); the whole picture without it",
      ),
      Flag.optional,
    ),
    scene: namedScene,
    range,
    backend,
  },
  Effect.fn("CLI.find")(
    function* ({
      file: target,
      input,
      nest,
      footage,
      text,
      reader,
      changes: wantChanges,
      point,
      region,
      scene,
      range,
    }) {
      const path = yield* Path.Path
      const shownFile = yield* near(target)
      if (Option.isSome(point)) {
        if (Option.isSome(footage) || Option.isSome(text) || wantChanges || Option.isSome(region)) {
          return yield* new PointAloneError({ file: shownFile })
        }
        const fs = yield* FileSystem.FileSystem
        const bytes = yield* fs.readFile(target)
        const asked = point.value
        const found = yield* Monitor.spinning(
          `finding the shapes at ${asked.x},${asked.y}`,
          Shapes.under(bytes, asked, shownFile),
        )
        const facts = `${shownFile} · ${found.width}×${found.height}`
        const lines = [
          facts,
          found.shapes.length === 0
            ? `Nothing is drawn at ${asked.x},${asked.y}`
            : `${found.shapes.length} ${found.shapes.length === 1 ? "shape" : "shapes"} at ${asked.x},${asked.y}, top first; --json gives each one's outline as a path`,
          ...found.shapes.map(Shapes.describe),
        ]
        return yield* answer(
          { file: shownFile, width: found.width, height: found.height, point: asked, shapes: found.shapes },
          lines,
          Effect.succeed<Cards.Shown>({
            _tag: "Find",
            file: shownFile,
            facts: facts.slice(shownFile.length + 3),
            rows: lines.slice(1).map((row) => ({ mark: "done" as const, text: row })),
          }),
        )
      }
      if (Option.isNone(footage)) {
        const media = yield* Media.probe(target).pipe(
          Effect.catchTag("MediaError", (error) =>
            Effect.fail(
              isFilm(target)
                ? new Media.MediaError({
                    file: shownFile,
                    reason: `${error.reason}. If it's a film, say which of its videos to look in, --footage Screen`,
                  })
                : error,
            ),
          ),
        )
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
      }
      // Through a film: where it draws the footage, frame by frame, and the video's frame it shows.
      if (!isFilm(target)) {
        return yield* new Media.MediaError({
          file: shownFile,
          reason: "--footage looks in the videos a film draws: give the film, Film.ts, or leave --footage out",
        })
      }
      const name = footage.value
      const prepared = yield* Monitor.spinning(`preparing ${shownFile}`, prepare(target, input, nest))
      const { fps, durationInFrames } = prepared.video
      const span = Option.isSome(range) ? yield* Position.toSpan(range.value, fps) : undefined
      const selected = yield* MovieInternal.select(prepared, { scene: Option.getOrUndefined(scene), span })
      const startFrame = selected?.startFrame ?? Composition.FrameIndex.make(0)
      const endFrame = startFrame + (selected?.durationInFrames ?? durationInFrames)
      const declared = [...prepared.assets.videos.keys()].map(String)
      const decoded = [...prepared.assets.videos.values()].find((video) => String(video.id) === name)
      if (decoded === undefined) {
        return yield* new FootageNotShownError({ footage: name, declared, startFrame, endFrame })
      }
      const videoFile = decoded.from.startsWith("file:") ? yield* path.fromFileUrl(new URL(decoded.from)) : decoded.from
      const media = yield* Media.probe(videoFile)
      // For changes, from the film's start: a change shows against what its playing showed before,
      // though that's before the frames asked for.
      const fromFrame = wantChanges ? 0 : startFrame
      const sizes = Layout.sizesOf(prepared.assets)
      const drawn = yield* Monitor.spinning(
        `finding ${name} over ${endFrame - fromFrame} frames`,
        Effect.forEach(
          Array.from({ length: endFrame - fromFrame }, (_, at) => fromFrame + at),
          (index) =>
            Effect.map(prepared.sceneAt(Composition.FrameIndex.make(index)), (picture) =>
              Svg.layout(picture, prepared.assets.fonts, sizes)
                .filter(
                  (laid) =>
                    laid.kind === "Video" &&
                    laid.asset === name &&
                    laid.picture !== undefined &&
                    laid.box !== undefined,
                )
                .map((laid) => ({ frame: index, laid })),
            ),
        ),
      )
      // Where each shows on the frame: in it, though the film draws it past its edges; a 3D
      // screen's texture, where the film draws the video.
      const frameSize = { width: prepared.video.width, height: prepared.video.height }
      const draws = drawn.flat().flatMap(({ frame, laid }) => {
        const shows: Find.Box | undefined =
          laid.texture !== undefined || laid.picture === undefined || laid.box === undefined
            ? undefined
            : Find.within(laid.box, frameSize)
        return laid.texture === undefined && shows === undefined ? [] : [{ frame, laid, shows }]
      })
      if (!draws.some(({ frame }) => frame >= startFrame)) {
        return yield* new FootageNotShownError({ footage: name, declared, startFrame, endFrame })
      }
      const looked = yield* regionIn(media, region)
      const found = yield* look(media, looked, {
        changes: wantChanges,
        text: Option.getOrUndefined(text),
        reader: Option.getOrUndefined(reader),
      })
      const shown: Array<Find.Shown> = draws.map(({ frame, laid, shows }) => ({
        frame,
        source: Find.shownAt(found.scanned.times, laid.picture?.time ?? 0, fps),
        time: laid.picture?.time ?? 0,
        placement: shows === undefined || laid.picture === undefined ? undefined : { ...laid.picture, shows },
        ...(laid.texture === undefined ? {} : { texture: laid.texture.name }),
      }))
      const size = { width: media.width, height: media.height }
      const asked = shown.filter(({ frame }) => frame >= startFrame)
      // Where the model says each shows, kept where the frames as drawn show it.
      const canvas = yield* (yield* Rasterizer.Rasterizer).prepare(prepared.assets)
      const drawnFrames = {
        width: frameSize.width,
        height: frameSize.height,
        // A box of the frame alone; with `back`, a playing of the footage drawn at another time.
        rgba: (index: number, box: Find.Box, back?: { readonly time: number; readonly then: number }) =>
          Effect.flatMap(prepared.sceneAt(Composition.FrameIndex.make(index)), (scene) =>
            canvas
              .rgba(
                Seen.cropScene(
                  scene,
                  box,
                  back === undefined
                    ? scene.root
                    : Scene.Group({ children: [Seen.footageAt(scene.root, name, back.time, back.then)] }),
                ),
                { background: "#000000" },
              )
              .pipe(
                Effect.catchTag(["OutOfReachError", "TextWithoutFontError"], (error) =>
                  Effect.fail(error.inFrame(Composition.FrameIndex.make(index))),
                ),
              ),
          ),
      }
      const seenChanges = wantChanges
        ? yield* Monitor.spinning(
            `checking the film's frames for ${found.changes.length} ${found.changes.length === 1 ? "change" : "changes"}`,
            Seen.seenChanges(
              Find.changeCandidates(
                found.changes,
                shown,
                size,
                Find.areasOf(found.scanned.steps, Media.scanOf(looked)),
              ).map((candidates) => candidates.filter(({ found }) => found.frame >= startFrame)),
              drawnFrames,
            ),
          )
        : undefined
      const changes = seenChanges?.changes
      const looking = found.text
      const seenText =
        looking === undefined
          ? undefined
          : yield* Monitor.spinning(
              `reading "${looking.wanted}" on the film's frames`,
              Effect.flatMap(Ocr.reading(looking.reader, looking.wanted), (read) =>
                Seen.seenOccurrences(
                  Find.filmOccurrences(looking.occurrences, asked, size),
                  looking.wanted,
                  drawnFrames,
                  read,
                ),
              ),
            )
      const occurrences = seenText?.occurrences
      const rate = Find.rateOf(found.scanned.times, media.headerRate)
      const warnings = Find.rateWarnings(rate)
      const shownFrames = [...new Set(asked.map(({ frame }) => frame))]
      const facts = `${name} (${yield* near(videoFile)}), ${media.width}×${media.height}, drawn on ${shownFrames.length} of frames ${startFrame}–${endFrame - 1}`
      const lines = [
        `${shownFile} · ${facts}`,
        ...(changes === undefined
          ? []
          : changes.length === 0
            ? ["No change in the region shows in the film"]
            : changes.map(Find.describeFilmChange)),
        ...(occurrences === undefined || found.text === undefined
          ? []
          : occurrences.length === 0
            ? [`"${found.text.wanted}" shows on no frame of the film`]
            : occurrences.map(Find.describeFilmOccurrence)),
        ...warnings.map((warning) => `Warning: ${warning}`),
      ]
      return yield* answer(
        {
          file: shownFile,
          footage: {
            name,
            file: yield* near(videoFile),
            width: media.width,
            height: media.height,
            ...(rate === undefined ? {} : { rate }),
          },
          fps,
          frames: {
            startFrame,
            endFrame,
            shown: shownFrames.length,
            drawn: (seenChanges?.drawn ?? 0) + (seenText?.drawn ?? 0),
          },
          region: looked,
          ...(changes === undefined ? {} : { changes }),
          ...(found.text === undefined || occurrences === undefined
            ? {}
            : {
                text: {
                  wanted: found.text.wanted,
                  reader: found.text.reader,
                  read: found.text.read + (seenText?.reads ?? 0),
                  occurrences,
                },
              }),
          warnings,
        },
        lines,
        Effect.succeed<Cards.Shown>({
          _tag: "Find",
          file: shownFile,
          facts,
          rows: [
            ...lines.slice(1, lines.length - warnings.length).map((row) => ({ mark: "done" as const, text: row })),
            ...warnings.map((warning) => ({ mark: "warn" as const, text: warning })),
          ],
        }),
      )
    },
    (effect, { backend }) => effect.pipe(Effect.provide(rasterizer(backend)), Effect.scoped, answering),
  ),
).pipe(
  Command.withDescription(
    "Find what is where, and when, in a video or a picture: when a region changes, where a text shows, which shapes of an SVG lie under a point. Through a film, on the frames that show it, as they're drawn",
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
    {
      command: 'corte find Film.ts --footage Screen --text "Allow once"',
      description: "The film's frames that show the words, and where on them",
    },
    {
      command: "corte find assets/clac-show.svg --point 2000,1200 --json",
      description: "The shapes a traced drawing has under a point, top first, each one's outline a path to clip to",
    },
    { command: "corte find screen.mp4", description: "Its size, length and the rate its frames really came at" },
  ]),
)
