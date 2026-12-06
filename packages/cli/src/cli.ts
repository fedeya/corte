#!/usr/bin/env bun
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as BunServices from "@effect/platform-bun/BunServices"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as Console from "effect/Console"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Stdio from "effect/Stdio"
import * as Stream from "effect/Stream"
import * as Digest from "effect/crypto/Digest"
import * as Argument from "effect/cli/Argument"
import * as CliError from "effect/cli/CliError"
import * as CliOutput from "effect/cli/CliOutput"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Prompt from "effect/cli/Prompt"
import * as TerminalCapabilities from "effect/cli/TerminalCapabilities"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Captions from "@corte/core/Captions"
import * as Composition from "@corte/core/Composition"
import type * as Film from "@corte/core/Film"
import type * as Mix from "@corte/core/Mix"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Rate from "@corte/core/internal/rate"
import * as Scenes from "@corte/core/internal/scenes"
import * as Moment from "@corte/core/Moment"
import * as Movie from "@corte/core/Movie"
import * as Output from "@corte/core/internal/output"
import * as Pixels from "@corte/core/Pixels"
import * as Rasterizer from "@corte/core/Rasterizer"
import * as Resvg from "@corte/core/Resvg"
import * as Svg from "@corte/core/internal/svg"
import * as Speech from "@corte/core/Speech"
import * as Still from "@corte/core/internal/still"
import * as Strip from "@corte/core/internal/strip"
import * as Check from "./check.ts"
import * as Focus from "./focus.ts"
import * as Motion from "./motion.ts"
import * as Snapshot from "./snapshot.ts"
import { doctor } from "./doctor.ts"
import { generate } from "./make.ts"
import * as Answer from "./answer.ts"
import { answer, formatter, near, written } from "./answer.ts"
import type * as Cards from "./cards.ts"
import { again, answering, flagValue, Hinted, Json, say } from "./report.ts"
import * as Monitor from "./monitor.ts"
import * as Position from "./position.ts"
import type * as Screen from "./screen.ts"
import * as Preview from "./preview.ts"
import * as Skill from "./skill.ts"
import type * as SkiaModule from "@corte/skia"
import * as SpeechInstall from "@corte/core/internal/speech-install"

// Skia brings a native addon; load it only when asked for.
const skia = Layer.unwrap(
  Effect.tryPromise({
    try: (): Promise<typeof SkiaModule> => import("@corte/skia"),
    catch: (cause) => new CliError.UserError({ userMessage: "Could not load the Skia backend.", cause }),
  }).pipe(Effect.map((module) => module.layer)),
)

const rasterizer = (backend: Rasterizer.Backend) => (backend === "skia-cpu" ? skia : Resvg.layer)

const sourceArgs = {
  composition: Argument.File("composition", { mustExist: true }).pipe(
    Argument.withDescription("Local TypeScript module exporting a Composition as default"),
  ),
  input: Flag.FileSchema("input", Schema.Json, { format: "json" }).pipe(
    Flag.withDescription("JSON for the film's props, which its `props` Schema decodes; without it, {}"),
    Flag.optional,
  ),
  nest: Flag.String("nest").pipe(
    Flag.withDescription(
      "Work on one nest the film lays out, by the name Film.nest gave it: at its size, in its own time, its shots as scenes",
    ),
    Flag.optional,
  ),
}

const at = Flag.String("at").pipe(
  Flag.withSchema(Position.PositionText),
  Flag.withDescription("Where: a zero-based frame (48), seconds (1.6s) or a timecode (00:00:01:18)"),
)
const namedScene = Flag.String("scene").pipe(
  Flag.withDescription("Select one named scene; frames are relative to it"),
  Flag.optional,
)
const samples = Flag.Int("samples").pipe(
  Flag.withSchema(Strip.Samples),
  Flag.withDescription("Number of frames in the contact sheet"),
  Flag.withDefault(6),
)
const stillPath = Flag.File("output").pipe(
  Flag.withSchema(
    Schema.String.check(
      Schema.isPattern(Still.pattern, { message: "The picture's name must end in .png, .jpg, .jpeg or .webp" }),
    ),
  ),
  Flag.withDescription(
    "Path for the picture: .png (keeps transparency), .jpg or .jpeg (smallest; transparency shows black, as in an MP4), or .webp (small, keeps transparency)",
  ),
)
const quality = Flag.Int("quality").pipe(
  Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
  Flag.withDescription(
    `How a .jpg or .webp trades size for detail, from 1 to 100 (default ${Still.defaultQuality}); a PNG is lossless`,
  ),
  Flag.optional,
)

/** `--quality` given for a PNG, which loses nothing and so has none. */
class LosslessError extends Schema.TaggedError<LosslessError>("corte/cli/LosslessError")("LosslessError", {
  output: Schema.String,
}) {
  override get message(): string {
    return `${this.output} is a PNG, which is lossless: --quality is for .jpg and .webp`
  }
}

/** The format the output's name asks for, and the quality a lossy one is written at. */
const stillOf = Effect.fnUntraced(function* (output: string, chosen: Option.Option<number>) {
  const format = Still.formatOf(output) ?? "png"
  if (format === "png" && Option.isSome(chosen)) {
    const typed = (yield* flagValue("--output")) ?? output
    const next = yield* again({ "--output": typed.replace(/\.png$/i, ".jpg") })
    return yield* new Hinted({ cause: new LosslessError({ output: typed }), next })
  }
  return { format, quality: Option.getOrElse(chosen, () => Still.defaultQuality) }
})

/** What the answer says of a still it wrote: its format, its size in bytes, and what it couldn't keep. */
const stillFacts = (format: Still.Format, drawn: Still.Drawn) => ({
  format,
  bytes: drawn.bytes.length,
  warnings:
    drawn.flattened === 0
      ? []
      : [
          `${(drawn.flattened * 100).toFixed(1)}% of the picture is transparent, which a JPEG can't be: it shows black there, as an MP4 does. Write .png or .webp to keep it`,
        ],
})
const moviePath = Flag.File("output").pipe(
  Flag.withSchema(Schema.String.check(Schema.isPattern(/\.(mp4|mov|webm|gif)$/i))),
  Flag.withDescription(
    "Path for the movie: .mp4 (H.264), .mov (ProRes 4444, keeps alpha), .webm (VP9, keeps alpha) or .gif",
  ),
)
const backend = Flag.Literals("backend", ["resvg", "skia-cpu"]).pipe(
  Flag.withDescription("Rasterizer: resvg everywhere, or skia-cpu (macOS ARM64), which decodes images once"),
  Flag.withDefault("resvg"),
)
const concurrency = Flag.Int("concurrency").pipe(
  Flag.withSchema(Movie.Concurrency),
  Flag.withDescription("Frames built and rasterized at once (default: one per core); they still reach FFmpeg in order"),
  Flag.optional,
)

const range = Flag.String("range").pipe(
  Flag.withSchema(Position.RangeText),
  Flag.withDescription(
    "Only start up to end, not counting it (local to --scene): frames, seconds or timecodes, 120:480, 1s:3.5s",
  ),
  Flag.optional,
)
const silent = Flag.Boolean("silent").pipe(Flag.withDescription("Leave the sound out"), Flag.withDefault(false))
const processes = Flag.Int("processes").pipe(
  Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }))),
  Flag.withDescription(
    "Render in this many processes, each its share of the frames, then join them without encoding again: " +
      "for frames built in TypeScript, such as sources of pixels, which one process builds one at a time",
  ),
  Flag.withDefault(1),
)
const frameList = Flag.String("frames").pipe(
  Flag.withSchema(Position.PositionList),
  Flag.withDescription(
    "Exact frames to show, comma separated (local to --scene): frames, seconds or timecodes, 0,20,1.5s,00:00:02:10",
  ),
  Flag.optional,
)

const load = Effect.fn("CLI.loadComposition")(function* (source: string) {
  const path = yield* Path.Path
  const url = yield* path.toFileUrl(path.resolve(source))
  const module: unknown = yield* Effect.tryPromise({
    try: () => import(url.href),
    catch: (cause) =>
      new CliError.UserError({
        userMessage: `Cannot load composition ${source}: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause,
      }),
  })
  const film = Predicate.hasProperty(module, "default") ? module.default : undefined
  // A module loaded at run time has no types left to check: `Composition.entry` checked them.
  if (Composition.isEntry(film)) return film
  return yield* new CliError.UserError({
    userMessage: Composition.isComposition(film)
      ? `${source} exports a composition that isn't an entry. Export it as \`export default Composition.entry(film)\`, which checks that it needs only what corte provides.`
      : `${source} must export its film as default: \`export default Composition.entry(film)\``,
    cause: source,
  })
})

// The composition, or the nest of it asked for, as a composition of its own.
const prepare = (source: string, input: Option.Option<unknown>, nest: Option.Option<string>) =>
  load(source).pipe(
    Effect.flatMap((film) =>
      Composition.decodeInput(film, Option.getOrUndefined(input)).pipe(
        Effect.flatMap((props) => Composition.prepare(film, props)),
      ),
    ),
    Effect.flatMap((prepared) =>
      Option.match(nest, { onNone: () => Effect.succeed(prepared), onSome: (name) => Scenes.findNest(prepared, name) }),
    ),
  )

const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(3)}s`
const peakRssMiB = Effect.sync(() => process.resourceUsage().maxRSS / 1024)

// A frame given with --scene past the scene's end, when the number, counted from the start of the
// whole, is in that scene: the command again, giving the scene's own frame it likely meant.
const isFrameError = Schema.is(Composition.FrameError)
const meantFrame = (error: unknown) =>
  isFrameError(error) && error.reason._tag === "OutsideSceneError" ? error.reason : undefined
const withMeant =
  (
    rewrite: (outside: {
      readonly frame: number
      readonly meant: number
    }) => Effect.Effect<Readonly<Record<string, string>>, never, Stdio.Stdio>,
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | Hinted, R | Stdio.Stdio> =>
    Effect.catch(effect, (error): Effect.Effect<never, E | Hinted, Stdio.Stdio> => {
      const outside = meantFrame(error)
      if (outside?.meant === undefined) return Effect.fail(error)
      return rewrite({ frame: outside.frame, meant: outside.meant }).pipe(
        Effect.flatMap(again),
        Effect.flatMap((next) => Effect.fail(new Hinted({ cause: error, next }))),
      )
    })
const meantAt = withMeant(({ meant }) => Effect.succeed({ "--at": String(meant) }))

const focusViews = Flag.String("focus").pipe(
  Flag.withDescription(
    "Crop round the views named, comma separated (Hand,Hose), wherever they are on the frame, scaled up when small",
  ),
  Flag.optional,
)

const frame = Command.make(
  "frame",
  { ...sourceArgs, at, scene: namedScene, focus: focusViews, output: stillPath, quality, backend },
  Effect.fn("CLI.frame")(
    function* ({ composition, input, nest, at, output, scene, focus, quality }) {
      const still = yield* stillOf(output, quality)
      const file = yield* near(composition)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const { fps } = prepared.video
      const selected = Option.isSome(scene) ? yield* Scenes.findScene(prepared, scene.value) : undefined
      const index = yield* Scenes.globalFrame(selected, yield* Position.toFrame(at, fps))
      const whole = yield* prepared.sceneAt(index)
      // Where each view landed, after every transform, in the frame's pixels.
      const views = Focus.placed(Svg.layout(whole, prepared.assets.fonts))
      const names = Option.isSome(focus) ? focus.value.split(",").map((name) => name.trim()) : []
      const focused = names.length === 0 ? undefined : yield* Focus.focus(whole, views, names, index)
      const picture = focused?.picture ?? whole
      const canvas = yield* (yield* Rasterizer.Rasterizer).prepare(prepared.assets)
      const drawn = yield* Monitor.spinning(
        `drawing frame ${index}`,
        Still.draw(canvas, picture, still.format, still.quality).pipe(
          Effect.catchTag(["OutOfReachError", "TextWithoutFontError"], (error) => Effect.fail(error.inFrame(index))),
        ),
      )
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
        },
        [
          `${output} · ${Position.describe(index, fps)} · ${width}×${height}`,
          ...(crop === undefined
            ? []
            : [
                `${names.join(", ")}: [${crop.left}, ${crop.top}]–[${crop.right}, ${crop.bottom}] of the frame, ${scale}×`,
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

const inspect = Command.make(
  "inspect",
  { ...sourceArgs, at, scene: namedScene },
  Effect.fn("CLI.inspect")(
    function* ({ composition, input, nest, at, scene: selection }) {
      const file = yield* near(composition)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const selected = Option.isSome(selection) ? yield* Scenes.findScene(prepared, selection.value) : undefined
      const localFrame = yield* Position.toFrame(at, prepared.video.fps)
      const index = yield* Scenes.globalFrame(selected, localFrame)
      const scene = yield* prepared.sceneAt(index)
      // Where each node lands once laid out, and what doesn't fit its box.
      const layout = Svg.layout(scene, prepared.assets.fonts)
      const result = {
        frame: index,
        time: index / prepared.video.fps,
        video: withRatio(prepared.video),
        scene,
        layout,
        views: Focus.placed(layout),
        ...(selected === undefined ? {} : { segment: selected, localFrame }),
      }
      const unfit = layout.flatMap(({ node, text, stack }) => [
        ...(text !== undefined && !text.fits
          ? [`${node}: text ${JSON.stringify(text.text)} doesn't fit its box at ${text.fontSize.toFixed(1)} px`]
          : []),
        ...(stack?.overflows === true ? [`${node}: what this stack holds overflows its box`] : []),
      ])
      yield* answer(
        result,
        [
          `${Position.describe(index, prepared.video.fps)} · ${result.time.toFixed(3)}s · ${scene.width}×${scene.height} · scene IR v${scene.version}`,
          JSON.stringify(scene.root, null, 2),
          ...unfit,
        ],
        Effect.succeed<Cards.Shown>({
          _tag: "Inspect",
          file,
          frame: index,
          fps: prepared.video.fps,
          width: scene.width,
          height: scene.height,
          version: scene.version,
          root: scene.root,
          unfit,
        }),
      )
    },
    Effect.scoped,
    meantAt,
    answering,
  ),
).pipe(
  Command.withDescription(
    "Inspect a frame: its scene IR, where each node lands once laid out, and what doesn't fit its box",
  ),
)

const motionViews = Flag.String("view").pipe(
  Flag.withSchema(Schema.String.check(Schema.isPattern(/[^,\s]/, { message: "Name a view to follow: --view Ball" }))),
  Flag.withDescription("The views to follow, comma separated (Ball,Kite), by the names they were made with"),
)
const every = Flag.Int("every").pipe(
  Flag.withSchema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  Flag.withDescription("Look at every this many frames: 1, every frame, catches every jump; more is quicker"),
  Flag.withDefault(1),
)

const motion = Command.make(
  "motion",
  {
    ...sourceArgs,
    view: motionViews,
    scene: namedScene,
    range,
    every,
    output: stillPath.pipe(
      Flag.withDescription(
        "Also draw the paths over the run's first frame, dimmed, to this picture: .png, .jpg or .webp",
      ),
      Flag.optional,
    ),
    backend,
  },
  Effect.fn("CLI.motion")(
    function* ({ composition, input, nest, view, scene, range, every, output }) {
      const file = yield* near(composition)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const { fps, width, height, durationInFrames } = prepared.video
      const span = Option.isSome(range) ? yield* Position.toSpan(range.value, fps) : undefined
      const selected = yield* MovieInternal.select(prepared, { scene: Option.getOrUndefined(scene), span })
      const startFrame = selected?.startFrame ?? Composition.FrameIndex.make(0)
      const endFrame = startFrame + (selected?.durationInFrames ?? durationInFrames)
      const names = [...new Set(view.split(",").map((name) => name.trim()))].filter((name) => name !== "")
      const indices = Array.from(
        { length: Math.ceil((endFrame - startFrame) / every) },
        (_, at) => startFrame + at * every,
      )
      // Where every view lands on each frame looked at, and the shot it's in.
      const frames = yield* Monitor.spinning(
        `following ${names.join(", ")} over ${indices.length} frames`,
        Effect.forEach(indices, (index) =>
          Effect.map(prepared.sceneAt(Composition.FrameIndex.make(index)), (picture): Motion.Frame => ({
            frame: index,
            shot: prepared.scenes.find(
              ({ startFrame: start, durationInFrames: length }) => index >= start && index < start + length,
            )?.name,
            instances: Focus.instances(Svg.layout(picture, prepared.assets.fonts)),
          })),
        ),
      )
      // Where each shot starts, from the film's shots rather than the samples: exact however sparse.
      const cuts = Motion.cutsOf(prepared.scenes, startFrame, endFrame)
      const motions = names.map((name) => Motion.analyze(name, frames, cuts, { width, height, fps }))
      const missing = motions.flatMap(({ view: name, drawn }) => (drawn === 0 ? [name] : []))
      if (missing.length > 0) {
        const drawn = [...new Set(frames.flatMap(({ instances }) => instances.map(({ view: name }) => name)))]
        return yield* new Motion.MotionError({ missing, startFrame, endFrame, drawn })
      }
      const coverage = { startFrame, endFrame, every, sampled: frames.length }
      // The paths over the run's first frame, when asked for.
      const drawn = Option.isNone(output)
        ? undefined
        : yield* Effect.gen(function* () {
            const still = yield* stillOf(output.value, Option.none())
            const reference = yield* prepared.sceneAt(startFrame)
            const picture = Motion.trail(reference, motions, {
              labeled: prepared.assets.fonts.defaultFamily !== undefined,
            })
            const canvas = yield* (yield* Rasterizer.Rasterizer).prepare(prepared.assets)
            const done = yield* Monitor.spinning(
              "drawing the paths",
              Still.draw(canvas, picture, still.format, still.quality).pipe(
                Effect.catchTag(["OutOfReachError", "TextWithoutFontError"], (error) =>
                  Effect.fail(error.inFrame(startFrame)),
                ),
              ),
            )
            const fs = yield* FileSystem.FileSystem
            yield* Output.publish(output.value, (path) => fs.writeFile(path, done.bytes))
            return { output: output.value, ...stillFacts(still.format, done), drawn: done }
          })
      const warnings = [...Motion.warningsOf(every), ...(drawn?.warnings ?? [])]
      const trail =
        drawn === undefined ? {} : { trail: { output: drawn.output, format: drawn.format, bytes: drawn.bytes } }
      yield* answer(
        { file, fps, width, height, frames: coverage, cuts, views: motions, ...trail, warnings },
        [
          `${file} · frames ${startFrame}–${endFrame - 1}${every > 1 ? `, every ${every}` : ""} · ${frames.length} looked at`,
          ...cuts.map(
            (cut) =>
              `cut at frame ${cut.frame}${cut.from === undefined ? "" : `: ${cut.from}`}${cut.to === undefined ? "" : ` → ${cut.to}`}`,
          ),
          ...motions.flatMap(Motion.describe),
          ...(drawn === undefined ? [] : [`The paths over frame ${startFrame}: ${drawn.output}`]),
          ...warnings.map((warning) => `Warning: ${warning}`),
        ],
        Effect.gen(function* () {
          const shown = drawn === undefined ? Option.none() : yield* Effect.option(drawn.drawn.preview)
          const card: Cards.Shown = {
            _tag: "Motion",
            file,
            fps,
            frames: coverage,
            cuts,
            views: motions,
            ...(Option.isSome(shown) ? { picture: { png: shown.value, width, height } } : {}),
            ...(drawn === undefined ? {} : { written: yield* written(drawn.output) }),
            warnings,
          }
          return card
        }),
      )
    },
    (effect, { backend }) => effect.pipe(Effect.provide(rasterizer(backend)), Effect.scoped, meantAt, answering),
  ),
).pipe(
  Command.withDescription(
    "Follow views over a run of frames: where each was, how fast it went, and where it entered, left or jumped",
  ),
  Command.withExamples([
    { command: "corte motion Film.ts --view Ball --json", description: "Where the ball goes over the whole film" },
    {
      command: "corte motion Film.ts --view Hand,Glove --scene catch --range 1s:2.5s",
      description: "Two views over a second and a half of one shot",
    },
    {
      command: "corte motion Film.ts --view Ball --every 5",
      description: "Every fifth frame: quicker, and a jump is placed between two samples",
    },
    {
      command: "corte motion Film.ts --view Ball,Kite --scene sky --output out/paths.png",
      description: "Both paths drawn over the shot's first frame, to see them at a glance",
    },
  ]),
)

// A sound or line in the timeline: the frames it spans, and its seconds.
interface Heard {
  readonly startFrame: number
  readonly endFrame: number
  readonly startSeconds: number
  readonly endSeconds: number
  readonly role: Mix.Role
  readonly speaker?: string
  readonly caption?: string
  readonly source: string
}

// A video's format as `--json` gives it: a rate that isn't whole also as the ratio FFmpeg writes,
// `rate: "30000/1001"`, since its `fps` is a double.
const withRatio = (video: Composition.Spec) =>
  Number.isInteger(video.fps) ? video : { ...video, rate: Rate.ratio(video.fps) }

// Seconds to the microsecond, as a timeline gives them, and a span of them as text.
const interval = (start: number, end: number) => `${start.toFixed(3)}–${end.toFixed(3)} s`
const secondsOf = (moment: Moment.Moment) => Number(Moment.toSeconds(moment).toFixed(6))
// The frames that start before a moment: the first frame at or after it is where something past it is gone.
const framesBefore = (moment: Moment.Moment, fps: Moment.FrameRate) =>
  moment.flicks <= 0 ? 0 : Moment.toFrame(Moment.fromFlicksUnsafe(moment.flicks - 1), fps) + 1

// A film's sounds and lines, exactly: from the frame each starts in to the first frame it's over by,
// and the seconds between. One the film doesn't play any of, wholly before or after it, stopped as it
// starts, or muted, isn't heard, as the soundtrack leaves it out; the warnings say so.
const filmAudio = (timing: Film.Timing, video: Composition.Spec): ReadonlyArray<Heard> => {
  const span = (start: Moment.Moment, end: Moment.Moment) => ({
    startFrame: Math.max(0, Moment.toFrame(start, video.fps)),
    endFrame: Math.min(video.durationInFrames, framesBefore(end, video.fps)),
    startSeconds: secondsOf(start),
    endSeconds: secondsOf(end),
  })
  // Between two frames, one that ends as it starts would still span the frame it's in; one at no gain
  // is placed, and plays nothing.
  const heardAt = ({ start, end, gain }: Pick<Film.Timing["sounds"][number], "start" | "end" | "gain">) =>
    gain > 0 && Moment.isGreaterThan(end, start)
  const heard: ReadonlyArray<Heard> = [
    ...timing.sounds
      .filter(heardAt)
      .map((sound) => ({ ...span(sound.start, sound.end), role: sound.role, source: sound.sound })),
    ...timing.lines
      .filter(heardAt)
      .map((line) => ({
        ...span(line.start, line.end),
        role: "dialogue" as const,
        ...(line.speaker === undefined ? {} : { speaker: line.speaker }),
        caption: line.caption ?? line.text,
        source: line.voice,
      })),
  ]
  return heard.filter(({ startFrame, endFrame }) => startFrame < endFrame)
}

// A line as a silence names it: what's said, and who says it.
interface Said {
  readonly speaker?: string
  readonly caption: string
}

// A silence between two lines: the frames no line plays on, the seconds between the one before
// ending and the next starting, and what plays under it, if anything.
interface Silence {
  readonly startFrame: number
  readonly endFrame: number
  readonly startSeconds: number
  readonly endSeconds: number
  readonly frames: number
  readonly seconds: number
  readonly after: Said
  readonly before: Said
  readonly under: ReadonlyArray<{ readonly role: Mix.Role; readonly source: string }>
}

const said = (line: Heard): Said => ({
  ...(line.speaker === undefined ? {} : { speaker: line.speaker }),
  caption: line.caption ?? line.source,
})

// The silences between a film's lines, held on at least one frame: lines that overlap are one stretch
// of talk, and what's before the first line or after the last isn't between lines.
const silencesOf = (heard: ReadonlyArray<Heard>): ReadonlyArray<Silence> => {
  const lines = heard
    .filter(({ role }) => role === "dialogue")
    .sort((a, b) => a.startSeconds - b.startSeconds || a.endSeconds - b.endSeconds)
  const others = heard.filter(({ role }) => role !== "dialogue")
  const silences: Array<Silence> = []
  let [talking] = lines
  for (const line of lines.slice(1)) {
    if (talking === undefined) break
    if (line.startFrame > talking.endFrame) {
      const start = talking.endSeconds
      const end = line.startSeconds
      silences.push({
        startFrame: talking.endFrame,
        endFrame: line.startFrame,
        startSeconds: start,
        endSeconds: end,
        frames: line.startFrame - talking.endFrame,
        seconds: Number((end - start).toFixed(6)),
        after: said(talking),
        before: said(line),
        under: [
          ...new Map(
            others.flatMap(({ role, source, startSeconds, endSeconds }) =>
              startSeconds < end && endSeconds > start ? [[`${role} ${source}`, { role, source }] as const] : [],
            ),
          ).values(),
        ],
      })
    }
    // The line that ends last is the one the next silence starts after.
    if (line.endSeconds >= talking.endSeconds) talking = line
  }
  return silences
}

const describeSilence = (silence: Silence) =>
  `${silence.frames} ${silence.frames === 1 ? "frame" : "frames"} without a line` +
  (silence.under.length === 0
    ? ", nothing plays"
    : `, under ${silence.under.map(({ role, source }) => `${role} ${source}`).join(", ")}`)

// The length a shot was given, in seconds; how far past it a shot of at least that length ran; and
// how much short of it a shot was cut, by a race or a timeout.
interface GivenLength {
  readonly holds: "exactly" | "atLeast"
  readonly seconds: number
  readonly overSeconds?: number
  readonly shortSeconds?: number
}

const lengthOf = (length: Film.ShotLength, start: Moment.Moment, end: Moment.Moment): GivenLength => {
  const seconds = Number(Duration.toSeconds(length.duration).toFixed(6))
  const ran = Number((Duration.toSeconds(Moment.distance(start, end)) - seconds).toFixed(6))
  const holds = length._tag === "Exactly" ? "exactly" : "atLeast"
  if (ran < 0) return { holds, seconds, shortSeconds: -ran }
  return holds === "atLeast" && ran > 0 ? { holds, seconds, overSeconds: ran } : { holds, seconds }
}

const describeLength = ({ holds, seconds, overSeconds, shortSeconds }: GivenLength) =>
  (holds === "exactly" ? `exactly ${seconds.toFixed(3)} s` : `at least ${seconds.toFixed(3)} s`) +
  (overSeconds === undefined ? "" : `, ran ${overSeconds.toFixed(3)} s over`) +
  (shortSeconds === undefined ? "" : `, cut ${shortSeconds.toFixed(3)} s short`)

const timeline = Command.make(
  "timeline",
  { ...sourceArgs },
  Effect.fn("CLI.timeline")(
    function* ({ composition, input, nest }) {
      const file = yield* near(composition)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const { video } = prepared
      const timing = prepared.layout?.timing
      // A film's shots with their seconds, and the length each was given; a composition's scenes as it named them.
      const scenes = prepared.scenes.map((scene) => {
        const shot = timing?.shots.find(({ key }) => key === scene.name)
        return shot === undefined
          ? scene
          : {
              ...scene,
              startSeconds: secondsOf(shot.start),
              endSeconds: secondsOf(shot.end),
              ...(shot.length === undefined ? {} : { length: lengthOf(shot.length, shot.start, shot.end) }),
            }
      })
      // Every overlay, in the order they started, with the frames it's on, as the film draws it, and the
      // shot it's part of.
      const overlays = (timing?.overlays ?? []).map(({ key, view, start, end, shot }) => {
        const { first, last } = Scenes.overlayFrames({ start, end }, { end: timing?.end ?? end, ...video })
        return {
          key,
          view,
          ...(shot === undefined ? {} : { shot }),
          startFrame: first,
          endFrame: last,
          startSeconds: secondsOf(start),
          endSeconds: secondsOf(end),
        }
      })
      // Every sound and line where it plays, lines at the length they were said: the frames to cut on.
      const sounds = timing === undefined ? [] : filmAudio(timing, video)
      // The silences between lines, the beats a scene holds, and what plays under each.
      const silences = silencesOf(sounds)
      // The nests it lays out, each a cut of its own that `--nest` works on.
      const nests = Scenes.nestsOf(prepared).map(([name, nested]) => ({
        name,
        width: nested.video.width,
        height: nested.video.height,
        durationInFrames: nested.video.durationInFrames,
        seconds: Number((nested.video.durationInFrames / nested.video.fps).toFixed(3)),
        scenes: nested.scenes.map((scene) => scene.name),
      }))
      // What the film likely gets wrong.
      const warnings = prepared.warnings
      const lines = [
        `${video.durationInFrames} frames · ${Rate.format(video.fps)}`,
        ...(scenes.length === 0 ? ["No named scenes"] : []),
        ...scenes.map(
          (scene) =>
            `${scene.name} · [${scene.startFrame}, ${scene.startFrame + scene.durationInFrames}) · ${scene.durationInFrames} frames` +
            ("startSeconds" in scene ? ` · ${interval(scene.startSeconds, scene.endSeconds)}` : "") +
            ("length" in scene && scene.length !== undefined ? ` · ${describeLength(scene.length)}` : "") +
            (scene.transition === undefined
              ? ""
              : ` · ${scene.transition.kind} over [${scene.transition.startFrame}, ${scene.transition.startFrame + scene.transition.durationInFrames})`),
        ),
        ...(overlays.length > 0 ? ["\nOverlays"] : []),
        ...overlays.map(
          (overlay) =>
            `${`[${overlay.startFrame}, ${overlay.endFrame})`.padEnd(12)} ${interval(overlay.startSeconds, overlay.endSeconds)}  ${overlay.key}` +
            (overlay.key === overlay.view ? "" : ` (${overlay.view})`) +
            (overlay.shot === undefined ? " · over the film" : ` · in ${overlay.shot}`) +
            (overlay.startFrame === overlay.endFrame ? " · on no frame" : ""),
        ),
        ...(nests.length > 0 ? ["\nNests (--nest <name> for one's own timeline)"] : []),
        ...nests.map(
          (nest) =>
            `${nest.name} · ${nest.width}×${nest.height} · ${nest.durationInFrames} frames · ${nest.seconds.toFixed(3)} s · ${nest.scenes.join(", ")}`,
        ),
        ...(sounds.length > 0 ? ["\nSounds and lines"] : []),
        // A silence after the clips that start on its frame: it starts as the line before it ends.
        ...[
          ...sounds.map((clip) => {
            const who = clip.speaker === undefined ? "" : `${clip.speaker}: `
            return { ...clip, kind: clip.role, text: `${who}${clip.caption ?? clip.source}` }
          }),
          ...silences.map((silence) => ({ ...silence, kind: "silence", text: describeSilence(silence) })),
        ]
          .sort((a, b) => a.startFrame - b.startFrame)
          .map(
            (row) =>
              `${`[${row.startFrame}, ${row.endFrame})`.padEnd(12)} ${interval(row.startSeconds, row.endSeconds)}  ${row.kind.padEnd(8)}  ${row.text}`,
          ),
        ...(warnings.length > 0 ? ["\nWarnings"] : []),
        ...warnings.map(({ frame, message }) => `frame ${String(frame).padEnd(8)} ${message}`),
      ]
      // Sounds and lines by the role they're mixed in, music first, as an editor stacks its tracks.
      const roles = ["music", "dialogue", "effects", "ambience"]
      const rank = (role: string) => (roles.includes(role) ? roles.indexOf(role) : roles.length)
      const tracks = [...new Set(sounds.map(({ role }) => role))]
        .sort((a, b) => rank(a) - rank(b))
        .map((role) => ({
          role,
          clips: sounds
            .filter((clip) => clip.role === role)
            .map((clip) => ({
              startFrame: clip.startFrame,
              endFrame: clip.endFrame,
              // What's said, which a short clip has room for, not who says it.
              label: clip.caption ?? clip.source,
            })),
        }))
      yield* answer(
        { video: withRatio(video), scenes, overlays, nests, sounds, silences, warnings },
        lines,
        Effect.succeed<Cards.Shown>({
          _tag: "Timeline",
          file,
          frames: video.durationInFrames,
          fps: video.fps,
          shots: scenes.map((scene) => ({
            startFrame: scene.startFrame,
            endFrame: scene.startFrame + scene.durationInFrames,
            label: scene.name,
          })),
          overlays: overlays.map((overlay) => ({
            startFrame: overlay.startFrame,
            endFrame: overlay.endFrame,
            label: overlay.key,
          })),
          tracks,
          silences: silences.map((silence) => ({
            startFrame: silence.startFrame,
            endFrame: silence.endFrame,
            label: `${silence.seconds.toFixed(2)}s`,
          })),
          nests: nests.map((nested) => nested.name),
          warnings,
        }),
      )
    },
    Effect.scoped,
    answering,
  ),
).pipe(
  Command.withDescription(
    "List a composition's scenes, and a film's overlays, sounds and lines, with the frames and seconds each spans, the silences between lines, and what looks wrong",
  ),
)

const strip = Command.make(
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

/**
 * A render split among `processes` children of this command, each its share of the frames, without
 * sound: then the parts joined in order, with the soundtrack mixed once and laid under them. Each
 * process builds its frames on a thread of its own, which is what frames built in TypeScript need.
 */
const inProcesses = Effect.fnUntraced(function* ({
  composition,
  input,
  output,
  nest,
  scene,
  span,
  silent,
  processes,
  backend,
  concurrency,
  prepared,
  count,
  offset,
  prepareMs,
}: {
  readonly composition: string
  readonly input: Option.Option<unknown>
  readonly output: string
  readonly nest: string | undefined
  readonly scene: string | undefined
  readonly span: Movie.Span | undefined
  readonly silent: boolean
  readonly processes: number
  readonly backend: Rasterizer.Backend
  readonly concurrency: number | undefined
  readonly prepared: Composition.Prepared<unknown>
  readonly count: number
  readonly offset: number
  readonly prepareMs: number
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const started = yield* Effect.clockWith((clock) => clock.currentTimeMillis)
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-render-" })
  const extension = path.extname(output)
  const sound = path.join(directory, "soundtrack.wav")
  const inputFile = Option.isSome(input) ? path.join(directory, "input.json") : undefined
  if (Option.isSome(input) && inputFile !== undefined) yield* fs.writeFileString(inputFile, JSON.stringify(input.value))
  // A part is told its frames as `--range` reads them: from the scene's start when it's given
  // `--scene`, from the film's otherwise; `offset` is where they are in the film.
  const asked = span?.startFrame ?? 0
  const shares = Math.min(processes, count)
  const parts = Array.from({ length: shares }, (_, index) => {
    const from = Math.floor((count * index) / shares)
    const to = Math.floor((count * (index + 1)) / shares)
    return { index, from, to, file: path.join(directory, `part-${String(index).padStart(3, "0")}${extension}`) }
  })
  const cores = yield* MovieInternal.defaultConcurrency
  const each = concurrency ?? Math.max(1, Math.round(cores / shares))
  const [runtime, script] = yield* Effect.sync(() => [process.execPath, process.argv[1] ?? ""] as const)
  const plan = yield* planOf({
    composition,
    prepared,
    scene,
    offset,
    count,
    how: `${backend} · ${shares} processes × ${each}`,
    shares: parts,
  })
  const { render } = yield* Monitor.watch(
    plan,
    Effect.fnUntraced(function* (monitor) {
      if (monitor.mode === "lines") {
        yield* Console.error(
          `Rendering ${scene === undefined ? "" : `${scene} · `}${count} frames in ${shares} processes · ${each} at once each`,
        )
      }
      // The sound first, mixed once for every part, then laid under them when they're joined.
      yield* monitor.phase("mixing the sound")
      const mixed = silent
        ? false
        : yield* Movie.soundtrack(prepared, {
            output: sound,
            ...(scene === undefined ? {} : { scene }),
            ...(span === undefined ? {} : { span }),
          })
      yield* monitor.phase(undefined)
      yield* Effect.forEach(
        parts,
        Effect.fnUntraced(function* ({ index, from, to, file }) {
          const label = `[${index + 1}/${shares}]`
          const child = yield* spawner.spawn(
            ChildProcess.make(
              runtime,
              [
                script,
                "render",
                composition,
                "--output",
                file,
                "--backend",
                backend,
                "--silent",
                "--range",
                `${asked + from}:${asked + to}`,
                "--concurrency",
                String(each),
                ...(nest === undefined ? [] : ["--nest", nest]),
                ...(scene === undefined ? [] : ["--scene", scene]),
                ...(inputFile === undefined ? [] : ["--input", inputFile]),
              ],
              { stdout: "ignore", env: { [Monitor.partVariable]: "1" }, extendEnv: true },
            ),
          )
          // The part's frames, as it reports them; anything else it says, passed on.
          const tail: Array<string> = []
          yield* child.stderr.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.runForEach((line) => {
              const read = Monitor.readPart(line)
              if (read._tag === "Frame") {
                return monitor.drawn({
                  lane: index,
                  index: from + read.index,
                  color: read.color < 0 ? undefined : read.color,
                  sceneMs: read.sceneMs,
                  rasterMs: read.rasterMs,
                })
              }
              if (read._tag === "Picture") return monitor.picture(index, read.picture)
              tail.push(read.line)
              if (tail.length > 12) tail.shift()
              return Console.error(`${label} ${read.line}`)
            }),
          )
          const code = yield* child.exitCode
          if (code !== 0) {
            return yield* new CliError.UserError({
              userMessage: `Part ${index + 1} of ${shares}, frames ${offset + from} to ${offset + to}, failed:\n${tail.join("\n")}`,
              cause: code,
            })
          }
        }, Effect.scoped),
        { concurrency: shares, discard: true },
      )
      const [first, ...rest] = parts.map(({ file }) => file)
      if (first === undefined) return yield* new CliError.UserError({ userMessage: "Nothing to render", cause: count })
      yield* monitor.phase(`joining ${shares} parts${mixed === true ? " over the sound" : ""}`)
      yield* Movie.join([first, ...rest], { output, soundtrack: mixed === true ? sound : undefined })
    }),
  )
  const finished = yield* Effect.clockWith((clock) => clock.currentTimeMillis)
  const milliseconds = finished - started + prepareMs
  yield* answer(
    { output, seconds: milliseconds / 1000, processes: shares },
    [`Wrote ${output} · ${seconds(finished - started)} in ${shares} processes`],
    renderedOf(render, {
      output,
      milliseconds,
      prepareMs,
      sceneMs: render.sceneMs,
      rasterMs: render.rasterMs,
      ffmpeg: undefined,
      processes: shares,
      memory: undefined,
    }),
  )
})

/** What the monitor needs to know of a render before it starts. */
const planOf = Effect.fnUntraced(function* ({
  composition,
  prepared,
  scene,
  offset,
  count,
  how,
  shares,
}: {
  readonly composition: string
  readonly prepared: Composition.Prepared<unknown>
  readonly scene: string | undefined
  readonly offset: number
  readonly count: number
  readonly how: string
  readonly shares: ReadonlyArray<{ readonly from: number; readonly to: number }>
}) {
  const path = yield* Path.Path
  const near = path.relative(path.resolve("."), composition)
  const plan: Monitor.Plan = {
    file: near.startsWith("..") ? composition : near,
    scene,
    width: prepared.video.width,
    height: prepared.video.height,
    fps: prepared.video.fps,
    how,
    offset,
    count,
    shots: prepared.scenes
      .map((shot) => ({
        name: shot.name,
        from: Math.max(0, shot.startFrame - offset),
        to: Math.min(count, shot.startFrame + shot.durationInFrames - offset),
      }))
      .filter((shot) => shot.to > shot.from),
    shares: shares.map(({ from, to }) => ({ from, to })),
  }
  return plan
})

// A level as a card gets it: an infinity, which a Schema number doesn't carry, by name.
const measured = (level: number): Cards.Decibels =>
  Number.isFinite(level) ? level : level > 0 ? "Infinity" : "-Infinity"

/** The card a render leaves on a terminal: its barcode, the file, and where the time went. */
const renderedOf = Effect.fnUntraced(function* (
  render: Screen.Render,
  facts: {
    readonly output: string
    readonly milliseconds: number
    readonly prepareMs: number
    readonly sceneMs: number
    readonly rasterMs: number
    readonly ffmpeg: { readonly cpuSeconds: number; readonly wallSeconds: number } | undefined
    readonly processes: number
    readonly memory: number | undefined
  },
) {
  const card: Cards.Shown = {
    _tag: "Rendered",
    count: render.count,
    fps: render.fps,
    width: render.width,
    height: render.height,
    shots: render.shots,
    colors: Array.from(render.colors),
    written: yield* written(facts.output),
    milliseconds: facts.milliseconds,
    prepareMs: facts.prepareMs,
    sceneMs: facts.sceneMs,
    rasterMs: facts.rasterMs,
    ...(facts.ffmpeg === undefined ? {} : { ffmpeg: facts.ffmpeg }),
    processes: facts.processes,
    ...(facts.memory === undefined ? {} : { memory: facts.memory }),
  }
  return card
})

const render = Command.make(
  "render",
  { ...sourceArgs, scene: namedScene, range, output: moviePath, backend, concurrency, silent, processes },
  Effect.fn("CLI.render")(
    function* ({
      composition,
      input,
      nest,
      output,
      scene,
      range,
      concurrency,
      silent,
      processes,
      backend: backendName,
    }) {
      const [prepTime, { prepared, selected, span }] = yield* Effect.timed(
        Monitor.spinning(
          `preparing ${composition}`,
          Effect.gen(function* () {
            const prepared = yield* prepare(composition, input, nest)
            const span = Option.isSome(range) ? yield* Position.toSpan(range.value, prepared.video.fps) : undefined
            const selected = yield* MovieInternal.select(prepared, { scene: Option.getOrUndefined(scene), span })
            return { prepared, selected, span }
          }),
        ),
      )
      const { width, height, fps, durationInFrames } = prepared.video
      const count = selected?.durationInFrames ?? durationInFrames
      const offset = selected?.startFrame ?? 0
      const named = Option.getOrUndefined(scene)
      const prepMs = Duration.toMillis(prepTime)
      if (processes > 1 && !output.toLowerCase().endsWith(".gif")) {
        return yield* inProcesses({
          composition,
          input,
          output,
          nest: Option.getOrUndefined(nest),
          scene: named,
          span,
          silent,
          processes,
          backend: backendName,
          concurrency: Option.getOrUndefined(concurrency),
          prepared,
          count,
          offset,
          prepareMs: prepMs,
        })
      }
      const parallel = Option.getOrUndefined(concurrency) ?? (yield* MovieInternal.defaultConcurrency)
      const { backend } = yield* Rasterizer.Rasterizer
      const plan = yield* planOf({
        composition,
        prepared,
        scene: named,
        offset,
        count,
        how: `${backend} · ${parallel} at once`,
        shares: [{ from: 0, to: count }],
      })
      const selection = { scene: named, span }
      const transparent = MovieInternal.transparent(MovieInternal.formatOf(output) ?? "mp4")
      // Movie.render, with the monitor watching each frame on its way to FFmpeg.
      const {
        result: [wallTime, encoder],
        render,
      } = yield* Monitor.watch(plan, (monitor) =>
        Effect.gen(function* () {
          if (monitor.mode === "lines") {
            yield* Console.error(
              `Rendering ${named === undefined ? "" : `${named} · `}${count} frames · ${width}×${height} at ${Rate.format(fps)} · ${backend} · ${parallel} at once`,
            )
          }
          return yield* Effect.timed(
            Movie.frames(prepared, { ...selection, concurrency: parallel, transparent }).pipe(
              Stream.tap((frame) =>
                monitor
                  .drawn({
                    lane: 0,
                    index: frame.index,
                    picture: { width, height, rgba: frame.rgba, transparent: frame.transparent },
                    sceneMs: frame.sceneMs,
                    rasterMs: frame.rasterMs,
                  })
                  .pipe(
                    Effect.andThen(
                      frame.index + 1 === frame.count ? monitor.phase("FFmpeg is finishing the file") : Effect.void,
                    ),
                  ),
              ),
              Stream.run(Movie.sink(prepared, { ...selection, output, audio: !silent })),
            ),
          )
        }),
      )
      const wallMs = Duration.toMillis(wallTime)
      const rss = yield* peakRssMiB
      yield* answer(
        {
          output,
          seconds: (prepMs + wallMs) / 1000,
          prepareSeconds: prepMs / 1000,
          sceneSeconds: render.sceneMs / 1000,
          rasterSeconds: render.rasterMs / 1000,
          ...(encoder === undefined ? {} : { ffmpeg: encoder }),
          peakRssMiB: rss,
        },
        [
          `Wrote ${output} · ${seconds(prepMs + wallMs)} total`,
          `Prepare ${seconds(prepMs)} · scene ${seconds(render.sceneMs)} · raster ${seconds(render.rasterMs)}`,
          ...(encoder === undefined
            ? []
            : [
                `FFmpeg ${encoder.cpuSeconds.toFixed(3)}s CPU · ${encoder.wallSeconds.toFixed(3)}s wall (includes input wait)`,
              ]),
          `Bun peak RSS: ${rss.toFixed(1)} MiB`,
        ],
        renderedOf(render, {
          output,
          milliseconds: prepMs + wallMs,
          prepareMs: prepMs,
          sceneMs: render.sceneMs,
          rasterMs: render.rasterMs,
          ffmpeg: encoder,
          processes: 1,
          memory: rss,
        }),
      )
    },
    (effect, { backend }) =>
      effect.pipe(Effect.provide([rasterizer(backend), Movie.Encoder.layer]), Effect.scoped, answering),
  ),
).pipe(
  Command.withDescription("Export a composition to MP4, MOV, WebM or GIF with FFmpeg"),
  Command.withExamples([
    { command: "corte render Film.ts --output out/film.mp4", description: "The whole film" },
    {
      command: "corte render Film.ts --scene title --silent --output out/title.mp4",
      description: "One shot, without sound",
    },
    {
      command: "corte render Film.ts --output out/film.mp4 --processes 4 --json",
      description: "In four processes, for frames built in TypeScript",
    },
  ]),
)

const captions = Command.make(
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

const port = Flag.Int("port").pipe(
  Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }))),
  Flag.withDescription("Port for the preview server"),
  Flag.withDefault(3210),
)

const preview = Command.make(
  "preview",
  { ...sourceArgs, port, backend },
  Effect.fn("CLI.preview")(
    function* ({ composition, input, nest, port }) {
      if (!(yield* Preview.isServer)) {
        const code = yield* Preview.watch({ json: yield* Json })
        if (code !== 0) {
          return yield* new CliError.UserError({
            userMessage: `The preview server exited with code ${code}`,
            cause: code,
          })
        }
        return
      }
      return yield* Preview.serve({
        prepare: prepare(composition, input, nest),
        file: composition,
        port,
        json: yield* Json,
      })
    },
    (effect, { backend }) => effect.pipe(Effect.provide(rasterizer(backend)), Effect.scoped, answering),
  ),
).pipe(Command.withDescription("Preview a composition in the browser; it reloads when you save"))

// Like `playwright install`: optional models come down on purpose, into corte's cache, once.
const megabytes = (bytes: number) => `${Math.round(bytes / 1e6)} MB`

const askForModels = Effect.gen(function* () {
  const terminal = yield* TerminalCapabilities.TerminalCapabilities
  // Without a terminal to ask in, the default model.
  if (!terminal.canPrompt) return Speech.Model.literals.filter((name) => name === "supertonic-3")
  const installed = yield* Effect.forEach(SpeechInstall.models, (model) => SpeechInstall.installed(model.name))
  return yield* Prompt.run(
    Prompt.MultiSelect<Speech.Model>({
      message: "Which speech models should corte install?",
      choices: SpeechInstall.models.map((model, index) => ({
        title: model.name,
        value: model.name,
        description: `${model.description} · ${megabytes(model.size)} · ${model.license}${installed[index] === true ? " · installed" : ""}`,
        selected: model.name === "supertonic-3",
      })),
      min: 1,
    }),
  )
})

// Whether the project can import a package, as the library will when a line is said.
const resolves = (name: string) =>
  Effect.try({ try: () => import.meta.resolve(name), catch: () => undefined }).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )

// The skill teaches a coding agent to make a film with this version of corte, brief to render.
const installSkill = Effect.gen(function* () {
  const path = yield* Path.Path
  const { shared, claude, linked, replaced } = yield* Skill.install(yield* Skill.source, path.resolve("."))
  const root = path.resolve(".")
  yield* say(
    { installed: "skill", path: path.relative(root, shared), claude: path.relative(root, claude), linked, replaced },
    [
      `${replaced ? "Replaced" : "Installed"} corte's skill in ${path.relative(root, shared)}`,
      `${linked ? "Linked" : "Copied"} it to ${path.relative(root, claude)} for Claude Code`,
      `Ask your agent to "use the corte skill to make a video about …", or type /corte in Claude Code`,
    ],
  )
})

const install = Command.make(
  "install",
  {
    what: Argument.Literals("what", ["speech", "hearing", "skill"]).pipe(
      Argument.withDescription(
        `speech: the models behind Speech.model's voices; hearing: the ears behind corte listen, ${SpeechInstall.hearing.title} (${megabytes(SpeechInstall.hearing.size)}); skill: corte's skill for coding agents, in this project`,
      ),
    ),
    models: Argument.Literals("model", Speech.Model.literals).pipe(
      Argument.variadic(),
      Argument.withDescription(
        `Which: ${SpeechInstall.models.map((model) => `${model.name} (${megabytes(model.size)})`).join(", ")}. Without one, corte asks`,
      ),
    ),
  },
  Effect.fn("CLI.install")(function* ({ what, models }) {
    if (what === "skill") {
      if (models.length > 0) {
        return yield* new CliError.UserError({ userMessage: "corte install skill takes no models", cause: models })
      }
      return yield* installSkill
    }
    // Without a terminal, or with --json, nothing to ask: the default model.
    const json = yield* Json
    const chosen: ReadonlyArray<Speech.Model> =
      what === "hearing"
        ? []
        : models.length > 0
          ? models
          : json
            ? Speech.Model.literals.filter((name) => name === "supertonic-3")
            : yield* askForModels
    const speakers = SpeechInstall.models.filter((model) => chosen.includes(model.name))
    const installed: Array<{ readonly name: string; readonly path: string }> = []
    for (const model of speakers) {
      yield* Console.error(`${model.title}: ${megabytes(model.size)}, ${model.license}`)
      installed.push({ name: model.name, path: yield* SpeechInstall.install(model.name) })
    }
    if (what === "hearing") {
      const ears = SpeechInstall.hearing
      yield* Console.error(`${ears.title}: ${megabytes(ears.size)}, ${ears.license}`)
      installed.push({ name: "hearing", path: yield* SpeechInstall.installHearing })
    }
    // The runtimes are npm packages of their own, which only projects that speak or listen need.
    const packages = [
      ...new Set([
        ...speakers.flatMap((model) => model.packages),
        ...(what === "hearing" ? SpeechInstall.hearing.packages : []),
      ]),
    ]
    const missing = yield* Effect.filter(packages, (name) => resolves(name).pipe(Effect.map((found) => !found)))
    yield* say({ installed, ...(missing.length === 0 ? {} : { next: `bun add ${missing.join(" ")}` }) }, [
      ...installed.map(({ name, path }) => `Installed ${name} in ${path}`),
      ...(missing.length === 0
        ? []
        : [`It also needs ${missing.join(" and ")} in your project: bun add ${missing.join(" ")}`]),
    ])
  }, answering),
).pipe(
  Command.withDescription(
    "Download optional models once, or add corte's skill for coding agents: corte install speech [models], corte install hearing, corte install skill",
  ),
  Command.withExamples([
    { command: "corte install speech kokoro", description: "The Kokoro voices" },
    { command: "corte install skill", description: "corte's skill, for the coding agent in this project" },
  ]),
)

const decibels = (value: number) =>
  Number.isFinite(value) ? `${value > 0 ? "+" : ""}${value.toFixed(1)}` : value > 0 ? "clear" : "silent"

const listen = Command.make(
  "listen",
  { ...sourceArgs, scene: namedScene, range },
  Effect.fn("CLI.listen")(
    function* ({ composition, input, nest, scene, range }) {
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
        clear: MovieInternal.clearMargin,
        fps,
        ...(hint === undefined ? {} : { hint }),
        warnings: heard.warnings,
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
          `${decibels(heard.loudness)} LUFS · true peak ${decibels(heard.truePeak)} dBTP · platforms play at about ${MovieInternal.platformLoudness}`,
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
    "Listen to the mix: its loudness, how far each voice stands over the music, and, with a model that hears, the words",
  ),
)

const safeArea = Flag.String("safe-area").pipe(
  Flag.withSchema(Check.SafeAreaText),
  Flag.withDescription(
    "Also warn of text past margins at the edges, as a platform's interface covers: one share of the frame's width and height for every edge (0.05), or four, top,right,bottom,left (0.15,0.18,0.35,0.11 for 9:16)",
  ),
  Flag.optional,
)

const check = Command.make(
  "check",
  { ...sourceArgs, safeArea },
  Effect.fn("CLI.check")(
    function* ({ composition, input, nest, safeArea: margin }) {
      const file = yield* near(composition)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const { fps, durationInFrames } = prepared.video
      const report = yield* Monitor.progress(`checking ${durationInFrames} frames`, durationInFrames, (checked) =>
        Check.check(prepared, { ...(Option.isSome(margin) ? { safeArea: margin.value } : {}), checked }),
      )
      const at = (frame: number) => `frame ${String(frame).padEnd(6)} ${(frame / fps).toFixed(1).padStart(6)}s`
      const errors = report.picture.filter(({ severity }) => severity === "error").length
      const found = report.undeclared.length + report.broken.length + errors
      const lines = [
        `${report.frames} frames · ${Rate.format(fps)}, each built and laid out as a render does`,
        ...(found === 0 ? ["Every frame builds, and draws only what the composition declares"] : []),
        ...(report.undeclared.length > 0 ? ["\nNot declared"] : []),
        ...report.undeclared.map(
          ({ firstFrame, lastFrame, frames, message }) =>
            `${at(firstFrame)}  ${message} (on ${frames} ${frames === 1 ? "frame" : `frames, to frame ${lastFrame}`})`,
        ),
        ...(report.broken.length > 0 ? ["\nFrames that don't build or draw"] : []),
        ...report.broken.map(
          ({ firstFrame, frames, message }) =>
            `${at(firstFrame)}  ${message}${frames === 1 ? "" : ` (and ${frames - 1} more ${frames === 2 ? "frame" : "frames"})`}`,
        ),
        ...(report.picture.length > 0 ? ["\nThe picture"] : []),
        ...report.picture.map(
          ({ firstFrame, lastFrame, frames, severity, code, shot, message }) =>
            `${at(firstFrame)}  ${severity} ${code}${shot === undefined ? "" : ` in ${shot}`}: ${message} (on ${frames} ${frames === 1 ? "frame" : `frames, to frame ${lastFrame}`})`,
        ),
        ...(report.footage.length > 0 ? ["\nFootage"] : []),
        ...report.footage.map(
          ({ firstFrame, lastFrame, frames, severity, code, nest, shot, message }) =>
            `${nest === undefined ? at(firstFrame) : `nest ${nest}, ${at(firstFrame)}`}  ${severity} ${code}${shot === undefined ? "" : ` in ${shot}`}: ${message} (on ${frames} ${frames === 1 ? "frame" : `frames, to frame ${lastFrame}`})`,
        ),
      ]
      const card = Effect.succeed<Cards.Shown>({
        _tag: "Check",
        file,
        frames: report.frames,
        fps,
        sections: [
          {
            title: "Not declared",
            findings: report.undeclared.map(({ firstFrame, lastFrame, frames, message }) => ({
              frame: firstFrame,
              severity: "error" as const,
              text: `${message} (on ${frames} ${frames === 1 ? "frame" : `frames, to frame ${lastFrame}`})`,
            })),
          },
          {
            title: "Frames that don't build or draw",
            findings: report.broken.map(({ firstFrame, frames, message }) => ({
              frame: firstFrame,
              severity: "error" as const,
              text: `${message}${frames === 1 ? "" : ` (and ${frames - 1} more ${frames === 2 ? "frame" : "frames"})`}`,
            })),
          },
          {
            title: "The picture",
            findings: report.picture.map(({ firstFrame, lastFrame, frames, severity, code, shot, message }) => ({
              frame: firstFrame,
              severity,
              text: `${code}${shot === undefined ? "" : ` in ${shot}`}: ${message} (on ${frames} ${frames === 1 ? "frame" : `frames, to frame ${lastFrame}`})`,
            })),
          },
          {
            title: "Footage",
            findings: report.footage.map(({ firstFrame, lastFrame, frames, severity, code, nest, shot, message }) => ({
              frame: firstFrame,
              severity,
              text: `${nest === undefined ? "" : `nest ${nest}: `}${code}${shot === undefined ? "" : ` in ${shot}`}: ${message} (on ${frames} ${frames === 1 ? "frame" : `frames, to frame ${lastFrame}`})`,
            })),
          },
        ],
      })
      if (found === 0) return yield* answer(report, lines, card)
      const message = `${found} ${found === 1 ? "thing" : "things"} to fix: declare what's named, fix the frames that fail, and make what overflows fit`
      if (yield* Json) yield* Console.log(JSON.stringify({ ok: false, code: "check_failed", message, ...report }))
      else yield* answer(report, lines, card)
      return yield* new Check.CheckFailed({ message, reported: true })
    },
    Effect.scoped,
    answering,
  ),
).pipe(
  Command.withDescription(
    "Build and lay out every frame, as a render does without drawing it, and name the fonts, images, videos and sources a frame draws that the composition doesn't declare, the frames that fail, the nodes resvg couldn't draw, text and stacks that overflow their boxes, text cut by the frame's edge, its texture's or, with --safe-area, the safe area's, characters a font lacks, and footage heard but never drawn or drawn on after its sound was stopped",
  ),
)

// --- Snapshots: approved frames, checked after an edit -------------------------------------------

const snapshotFolder = Flag.Directory("snapshots").pipe(
  Flag.withDescription("Where the approved frames are kept; by default snapshots/<Film> next to the film"),
  Flag.optional,
)

/** No manifest where a check or a forget looks: nothing was approved there yet. */
class NoSnapshotsError extends Schema.TaggedError<NoSnapshotsError>("corte/cli/NoSnapshotsError")("NoSnapshotsError", {
  folder: Schema.String,
}) {
  override get message(): string {
    return `No frames approved in ${this.folder}: approve some first with corte snapshot save`
  }
}

/** `corte snapshot check` found frames that aren't as approved: its report is out already. */
class SnapshotMismatch extends Schema.TaggedError<SnapshotMismatch>("corte/cli/SnapshotMismatch")("SnapshotMismatch", {
  message: Schema.String,
  reported: Schema.Literal(true),
}) {}

/** The folder a film's approved frames are in, its manifest, and the manifest's path to the film. */
const snapshotsOf = Effect.fnUntraced(function* (composition: string, chosen: Option.Option<string>) {
  const path = yield* Path.Path
  const film = path.resolve(composition)
  const stem = path.basename(film).replace(/\.[^.]+$/, "")
  const folder = Option.isSome(chosen) ? path.resolve(chosen.value) : path.join(path.dirname(film), "snapshots", stem)
  return { folder, manifest: path.join(folder, "manifest.json"), film: path.relative(folder, film), stem }
})

/** The manifest in a folder, none if nothing was approved there. */
const readManifest = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem
  if (!(yield* fs.exists(file))) return Option.none<Snapshot.Manifest>()
  return Option.some(yield* Schema.decodeEffect(Snapshot.ManifestJson)(yield* fs.readFileString(file)))
})

const writeManifest = Effect.fnUntraced(function* (file: string, manifest: Snapshot.Manifest) {
  const fs = yield* FileSystem.FileSystem
  yield* fs.writeFileString(file, `${JSON.stringify(manifest, null, 2)}\n`)
})

/** What tells this film's frames from another's of the same file: its input and its nest. */
const inputDigest = Effect.fnUntraced(function* (input: Option.Option<unknown>, nest: Option.Option<string>) {
  const digest = yield* Digest.Digest
  const said = JSON.stringify({ input: Option.getOrNull(input), nest: Option.getOrNull(nest) })
  return (yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(said))).slice(0, 12)
})

const snapshotSave = Command.make(
  "save",
  {
    ...sourceArgs,
    scene: namedScene,
    frames: Flag.String("frames").pipe(
      Flag.withSchema(Position.PositionList),
      Flag.withDescription(
        "The frames to approve, comma separated (local to --scene): frames, seconds or timecodes, 0,20,1.5s",
      ),
    ),
    snapshots: snapshotFolder,
    backend,
  },
  Effect.fn("CLI.snapshotSave")(
    function* ({ composition, input, nest, scene, frames, snapshots, backend }) {
      const file = yield* near(composition)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const { fps, width, height } = prepared.video
      const where = yield* snapshotsOf(composition, snapshots)
      const selected = Option.isSome(scene) ? yield* Scenes.findScene(prepared, scene.value) : undefined
      const digest = yield* inputDigest(input, nest)
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.makeDirectory(where.folder, { recursive: true })
      const canvas = yield* (yield* Rasterizer.Rasterizer).prepare(prepared.assets)
      const drawn = yield* Monitor.spinning(
        `approving ${frames.length} ${frames.length === 1 ? "frame" : "frames"}`,
        Effect.forEach(frames, (position) =>
          Effect.gen(function* () {
            const index = yield* Scenes.globalFrame(selected, yield* Position.toFrame(position, fps))
            const picture = yield* prepared.sceneAt(index)
            // Each frame by the shot it's in, so a shot added before it doesn't lose it.
            const shot =
              selected ??
              prepared.scenes.find(
                ({ startFrame, durationInFrames }) => index >= startFrame && index < startFrame + durationInFrames,
              )
            const at = { ...(shot === undefined ? {} : { shot: shot.name }), frame: index - (shot?.startFrame ?? 0) }
            const png = yield* canvas
              .png(picture)
              .pipe(
                Effect.catchTag(["OutOfReachError", "TextWithoutFontError"], (error) =>
                  Effect.fail(error.inFrame(index)),
                ),
              )
            const name = Snapshot.fileOf(at)
            const sample: Snapshot.Sample = {
              ...at,
              filmFrame: index,
              file: name,
              width,
              height,
              fps,
              backend,
              input: digest,
            }
            return { sample, png }
          }),
        ),
      )
      // Nothing is written until every frame is drawn: a frame that fails leaves the approvals as
      // they were. Each picture goes in under a name of its own, then takes the approved one's place.
      // A frame asked for twice, as `0,0` or `0,0.01s` at 10 fps, is approved once.
      const unique = [...new Map(drawn.map((each) => [each.sample.file, each])).values()]
      const before = yield* readManifest(where.manifest)
      yield* Effect.forEach(unique, ({ sample, png }) =>
        fs.writeFile(path.join(where.folder, `${sample.file}.new`), png),
      )
      yield* Effect.forEach(unique, ({ sample }) =>
        fs.rename(path.join(where.folder, `${sample.file}.new`), path.join(where.folder, sample.file)),
      )
      const saved = unique.map(({ sample }) => sample)
      const samples = Snapshot.merge(Option.match(before, { onNone: () => [], onSome: (kept) => kept.samples }), saved)
      yield* writeManifest(where.manifest, { version: 1, film: where.film, samples })
      const folder = yield* near(where.folder)
      yield* answer(
        { folder, manifest: yield* near(where.manifest), saved, approved: samples.length },
        [
          ...saved.map(
            (sample) =>
              `approved ${Snapshot.keyOf(sample)}, frame ${sample.filmFrame} of the film: ${path.join(folder, sample.file)}`,
          ),
          `${samples.length} ${samples.length === 1 ? "frame" : "frames"} approved in ${folder}`,
        ],
        Effect.gen(function* () {
          const card: Cards.Shown = {
            _tag: "Snapshot",
            file,
            command: "snapshot save",
            rows: saved.map((sample) => ({
              mark: "done" as const,
              text: `approved ${Snapshot.keyOf(sample)}, frame ${sample.filmFrame} of the film`,
            })),
            summary: `${samples.length} ${samples.length === 1 ? "frame" : "frames"} approved`,
            written: yield* written(where.manifest),
          }
          return card
        }),
      )
    },
    (effect, { backend }) => effect.pipe(Effect.provide(rasterizer(backend)), Effect.scoped, meantAt, answering),
  ),
).pipe(
  Command.withDescription(
    "Approve frames: keep each as a PNG, by the shot it's in and its frame there, to check the film against after an edit; saving one again approves it as it is now",
  ),
  Command.withExamples([
    {
      command: "corte snapshot save Film.ts --scene ending --frames 0,2s,last",
      description: "Approve three frames of the shot named ending",
    },
    {
      command: "corte snapshot save Film.ts --frames 0,300,1200",
      description: "Approve frames of the film, each kept by the shot it's in",
    },
  ]),
)

const snapshotCheck = Command.make(
  "check",
  {
    ...sourceArgs,
    snapshots: snapshotFolder,
    diffs: Flag.Directory("diffs").pipe(
      Flag.withDescription(
        "Where to write each changed frame, approved and now side by side; by default out/snapshots/<Film>",
      ),
      Flag.optional,
    ),
    tolerance: Flag.Finite("tolerance").pipe(
      Flag.withSchema(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
      Flag.withDescription("The share of a frame's pixels that may differ and still pass, from 0 to 1; 0 by default"),
      Flag.withDefault(0),
    ),
    backend,
  },
  Effect.fn("CLI.snapshotCheck")(
    function* ({ composition, input, nest, snapshots, diffs, tolerance, backend }) {
      const json = yield* Json
      const file = yield* near(composition)
      const where = yield* snapshotsOf(composition, snapshots)
      const manifest = yield* readManifest(where.manifest)
      if (Option.isNone(manifest)) return yield* new NoSnapshotsError({ folder: yield* near(where.folder) })
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const { fps, width, height, durationInFrames } = prepared.video
      const now = { width, height, fps, backend, input: yield* inputDigest(input, nest) }
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const out = Option.isSome(diffs) ? path.resolve(diffs.value) : path.resolve("out", "snapshots", where.stem)
      const canvas = yield* (yield* Rasterizer.Rasterizer).prepare(prepared.assets)
      const results = yield* Monitor.spinning(
        `checking ${manifest.value.samples.length} approved frames`,
        Effect.forEach(manifest.value.samples, (sample) =>
          Effect.gen(function* () {
            const shot =
              sample.shot === undefined ? undefined : prepared.scenes.find(({ name }) => name === sample.shot)
            const missing = (
              reason: "shot_gone" | "past_shot_end" | "past_film_end" | "picture_gone",
              message: string,
            ): Snapshot.Result => ({ status: "missing", sample, reason, message })
            if (sample.shot !== undefined && shot === undefined) {
              return missing("shot_gone", `the film has no shot named ${sample.shot} now`)
            }
            if (shot !== undefined && sample.frame >= shot.durationInFrames) {
              return missing(
                "past_shot_end",
                `${shot.name} is ${shot.durationInFrames} frames now, and this was its frame ${sample.frame}`,
              )
            }
            const filmFrame = (shot?.startFrame ?? 0) + sample.frame
            if (filmFrame >= durationInFrames) {
              return missing(
                "past_film_end",
                `the film is ${durationInFrames} frames now, and this was its frame ${filmFrame}`,
              )
            }
            const reference = path.join(where.folder, sample.file)
            if (!(yield* fs.exists(reference))) {
              return missing("picture_gone", `its picture ${sample.file} isn't in the folder`)
            }
            const differs = Snapshot.differences(sample, now)
            if (differs.length > 0) return { status: "incomparable", sample, differs } satisfies Snapshot.Result
            const index = Composition.FrameIndex.make(filmFrame)
            const expected = yield* Still.decode("png", yield* fs.readFile(reference))
            const actual = yield* canvas
              .rgba(yield* prepared.sceneAt(index))
              .pipe(
                Effect.catchTag(["OutOfReachError", "TextWithoutFontError"], (error) =>
                  Effect.fail(error.inFrame(index)),
                ),
              )
            if (expected.width !== width || expected.height !== height) {
              const differs = [`size: its picture is ${expected.width}×${expected.height}, the film ${width}×${height}`]
              return { status: "incomparable", sample, differs } satisfies Snapshot.Result
            }
            const difference = Snapshot.compare(expected.rgba, actual, width)
            if (difference.pixels <= tolerance && (tolerance > 0 || difference.box === undefined)) {
              return { status: "unchanged", sample, filmFrame, difference } satisfies Snapshot.Result
            }
            yield* fs.makeDirectory(out, { recursive: true })
            const diff = path.join(out, sample.file.replace(/\.png$/, ".diff.png"))
            yield* fs.writeFile(diff, Still.toPng(Snapshot.sideBySide(expected.rgba, actual, width, height)))
            return {
              status: "changed",
              sample,
              filmFrame,
              difference,
              diff: yield* near(diff),
            } satisfies Snapshot.Result
          }),
        ),
      )
      const count = (status: Snapshot.Result["status"]) => results.filter((result) => result.status === status).length
      const counts = {
        unchanged: count("unchanged"),
        changed: count("changed"),
        missing: count("missing"),
        incomparable: count("incomparable"),
      }
      const report = { folder: yield* near(where.folder), counts, samples: results }
      const failing = results.length - counts.unchanged
      const summary =
        failing === 0
          ? `All ${results.length} approved frames as approved`
          : `${failing} of ${results.length} approved frames not as approved: ${counts.changed} changed, ${counts.missing} missing, ${counts.incomparable} not comparable`
      const lines = [...results.map(Snapshot.describe), summary]
      const card = Effect.gen(function* () {
        const first = results.find((result) => result.status === "changed")
        const picture =
          first === undefined
            ? Option.none()
            : Option.flatMap(yield* Effect.option(fs.readFile(path.resolve(first.diff))), Answer.picture)
        const shown: Cards.Shown = {
          _tag: "Snapshot",
          file,
          command: "snapshot check",
          rows: results.map((result) => ({
            mark:
              result.status === "unchanged"
                ? ("done" as const)
                : result.status === "changed"
                  ? ("wrong" as const)
                  : ("warn" as const),
            text: Snapshot.describe(result),
          })),
          summary,
          ...(Option.isSome(picture) ? { picture: picture.value } : {}),
        }
        return shown
      })
      if (failing === 0) return yield* answer(report, lines, card)
      const message = `${summary}. Look at each diff; approve what was meant with corte snapshot save, and fix the rest`
      if (json) yield* Console.log(JSON.stringify({ ok: false, code: "snapshot_mismatch", message, ...report }))
      else yield* answer(report, lines, card)
      return yield* new SnapshotMismatch({ message, reported: true })
    },
    (effect, { backend }) => effect.pipe(Effect.provide(rasterizer(backend)), Effect.scoped, meantAt, answering),
  ),
).pipe(
  Command.withDescription(
    "Check a film against its approved frames: draw only those, each at its frame in its shot, and say which are unchanged, changed (with a picture of the change), missing or not comparable; fails unless all are as approved",
  ),
  Command.withExamples([
    { command: "corte snapshot check Film.ts --json", description: "After an edit: did the approved frames survive?" },
    {
      command: "corte snapshot check Film.ts --tolerance 0.001",
      description: "Let a thousandth of each frame's pixels differ",
    },
  ]),
)

const snapshotForget = Command.make(
  "forget",
  {
    composition: sourceArgs.composition,
    scene: Flag.String("scene").pipe(
      Flag.withDescription(
        "The shot whose approved frames to forget; without it, those of a film whose frames aren't in named shots",
      ),
      Flag.optional,
    ),
    frames: Flag.String("frames").pipe(
      Flag.withSchema(
        Schema.String.check(Schema.isPattern(/^\d+(,\d+)*$/, { message: "Frames in the shot, comma separated: 0,30" })),
      ),
      Flag.withDescription("Only these frames (of the shot, with --scene), comma separated; all of them without it"),
      Flag.optional,
    ),
    snapshots: snapshotFolder,
  },
  Effect.fn("CLI.snapshotForget")(
    function* ({ composition, scene, frames, snapshots }) {
      const file = yield* near(composition)
      const where = yield* snapshotsOf(composition, snapshots)
      const manifest = yield* readManifest(where.manifest)
      if (Option.isNone(manifest)) return yield* new NoSnapshotsError({ folder: yield* near(where.folder) })
      const forgotten = Snapshot.chosen(
        manifest.value.samples,
        Option.getOrUndefined(scene),
        Option.getOrUndefined(Option.map(frames, (list) => list.split(",").map(Number))),
      )
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const samples = manifest.value.samples.filter((sample) => !forgotten.includes(sample))
      // The manifest first: a picture left behind is only a file, an approval without one a failure.
      yield* writeManifest(where.manifest, { ...manifest.value, samples })
      yield* Effect.forEach(forgotten, (sample) => fs.remove(path.join(where.folder, sample.file), { force: true }))
      const lines = [
        ...forgotten.map((sample) => `forgot ${Snapshot.keyOf(sample)}`),
        `${samples.length} ${samples.length === 1 ? "frame" : "frames"} approved`,
      ]
      yield* answer(
        { forgotten: forgotten.map(Snapshot.keyOf), approved: samples.length },
        lines,
        Effect.succeed<Cards.Shown>({
          _tag: "Snapshot",
          file,
          command: "snapshot forget",
          rows: forgotten.map((sample) => ({ mark: "done" as const, text: `forgot ${Snapshot.keyOf(sample)}` })),
          summary: lines.at(-1) ?? "",
        }),
      )
    },
    Effect.scoped,
    answering,
  ),
).pipe(
  Command.withDescription(
    "Forget approved frames of a shot, or of a film without shots, all of them or some: for what was cut or shortened on purpose, after a check says they're missing",
  ),
)

const snapshot = Command.make("snapshot").pipe(
  Command.withDescription(
    "Approve frames, and check a film against them after an edit: save, check, forget. A check draws only the approved frames",
  ),
  Command.withSubcommands([snapshotSave, snapshotCheck, snapshotForget]),
)

const cli = Command.make("corte").pipe(
  Command.withDescription("Render TypeScript compositions with Effect UI"),
  Command.withSubcommands([
    frame,
    inspect,
    motion,
    snapshot,
    timeline,
    check,
    strip,
    render,
    captions,
    listen,
    preview,
    generate,
    doctor,
    install,
  ]),
  Command.withGlobalFlags([Json]),
  Command.run({ version: "0.0.0" }),
  // Errors as a card at a terminal.
  Effect.provideServiceEffect(CliOutput.Formatter, formatter),
  // A film's voices say their lines on this machine, and heard by corte listen; nothing
  // loads until a line is said or heard. The GPU opens when a source first draws on it.
  Effect.provide([Speech.layer(), Speech.transcriber, Pixels.Gpu.layer]),
  Effect.provide([BunServices.layer, BunCrypto.layerDigest, FetchHttpClient.layer]),
)

BunRuntime.runMain(cli)
