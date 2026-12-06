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
import * as Ref from "effect/Ref"
import * as Schema from "effect/Schema"
import type * as Stdio from "effect/Stdio"
import * as Stream from "effect/Stream"
import * as Argument from "effect/cli/Argument"
import * as CliError from "effect/cli/CliError"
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
import * as Strip from "@corte/core/internal/strip"
import * as Check from "./check.ts"
import * as Focus from "./focus.ts"
import { doctor } from "./doctor.ts"
import { generate } from "./make.ts"
import { again, answering, flagValue, Hinted, Json, say } from "./report.ts"
import * as Position from "./position.ts"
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
const pngPath = Flag.File("output").pipe(
  Flag.withSchema(Schema.String.check(Schema.isPattern(/\.png$/i))),
  Flag.withDescription("Path for the PNG"),
)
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
  { ...sourceArgs, at, scene: namedScene, focus: focusViews, output: pngPath, backend },
  Effect.fn("CLI.frame")(
    function* ({ composition, input, nest, at, output, scene, focus }) {
      const prepared = yield* prepare(composition, input, nest)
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
      const png = yield* canvas
        .png(picture)
        .pipe(
          Effect.catchTag(["OutOfReachError", "TextWithoutFontError"], (error) => Effect.fail(error.inFrame(index))),
        )
      const fs = yield* FileSystem.FileSystem
      yield* Output.publish(output, (path) => fs.writeFile(path, png))
      const { crop, scale } = focused ?? {}
      yield* say(
        {
          output,
          frame: index,
          time: index / fps,
          width: picture.width,
          height: picture.height,
          views,
          ...(crop === undefined ? {} : { focus: { views: names, crop, scale } }),
        },
        [
          `${output} · ${Position.describe(index, fps)} · ${picture.width}×${picture.height}`,
          ...(crop === undefined
            ? []
            : [
                `${names.join(", ")}: [${crop.left}, ${crop.top}]–[${crop.right}, ${crop.bottom}] of the frame, ${scale}×`,
              ]),
        ],
      )
    },
    (effect, { backend }) => effect.pipe(Effect.provide(rasterizer(backend)), Effect.scoped, meantAt, answering),
  ),
).pipe(
  Command.withDescription("Render a single frame to PNG"),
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
  ]),
)

const inspect = Command.make(
  "inspect",
  { ...sourceArgs, at, scene: namedScene },
  Effect.fn("CLI.inspect")(
    function* ({ composition, input, nest, at, scene: selection }) {
      const prepared = yield* prepare(composition, input, nest)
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
      yield* say(result, [
        `${Position.describe(index, prepared.video.fps)} · ${result.time.toFixed(3)}s · ${scene.width}×${scene.height} · scene IR v${scene.version}`,
        JSON.stringify(scene.root, null, 2),
        ...unfit,
      ])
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

// The whole second of film a frame starts in.
const secondOf = (frame: number, fps: Moment.FrameRate) =>
  Math.floor(Rate.frameStart(frame, fps) / Rate.flicksPerSecond)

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
      const prepared = yield* prepare(composition, input, nest)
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
        ...[...sounds]
          .sort((a, b) => a.startFrame - b.startFrame)
          .map((clip) => {
            const range = `[${clip.startFrame}, ${clip.endFrame})`.padEnd(12)
            const who = clip.speaker === undefined ? "" : `${clip.speaker}: `
            return `${range} ${interval(clip.startSeconds, clip.endSeconds)}  ${clip.role.padEnd(8)}  ${who}${clip.caption ?? clip.source}`
          }),
        ...(warnings.length > 0 ? ["\nWarnings"] : []),
        ...warnings.map(({ frame, message }) => `frame ${String(frame).padEnd(8)} ${message}`),
      ]
      yield* say({ video: withRatio(video), scenes, overlays, nests, sounds, warnings }, lines)
    },
    Effect.scoped,
    answering,
  ),
).pipe(
  Command.withDescription(
    "List a composition's scenes, and a film's overlays, sounds and lines, with the frames and seconds each spans, and what looks wrong",
  ),
)

const strip = Command.make(
  "strip",
  { ...sourceArgs, scene: namedScene, samples, frames: frameList, output: pngPath, backend },
  Effect.fn("CLI.strip")(
    function* ({ composition, input, nest, scene, samples, frames, output }) {
      const prepared = yield* prepare(composition, input, nest)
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
      yield* Strip.write(prepared, { output, samples, scene: Option.getOrUndefined(scene), frames: shown }).pipe(
        meantInList,
      )
      yield* say({ output }, [`Wrote ${output}`])
    },
    (effect, { backend }) => effect.pipe(Effect.provide(rasterizer(backend)), Effect.scoped, answering),
  ),
).pipe(
  Command.withDescription("Render a labeled PNG contact sheet"),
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
}) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const started = yield* Effect.clockWith((clock) => clock.currentTimeMillis)
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "corte-render-" })
  const extension = path.extname(output)
  // The sound first, mixed once for every part, then laid under them when they're joined.
  const sound = path.join(directory, "soundtrack.wav")
  const mixed = silent
    ? false
    : yield* Movie.soundtrack(prepared, {
        output: sound,
        ...(scene === undefined ? {} : { scene }),
        ...(span === undefined ? {} : { span }),
      })
  const inputFile = Option.isSome(input) ? path.join(directory, "input.json") : undefined
  if (Option.isSome(input) && inputFile !== undefined) yield* fs.writeFileString(inputFile, JSON.stringify(input.value))
  const offset = span?.startFrame ?? 0
  const shares = Math.min(processes, count)
  const parts = Array.from({ length: shares }, (_, index) => {
    const from = offset + Math.floor((count * index) / shares)
    const to = offset + Math.floor((count * (index + 1)) / shares)
    return { index, from, to, file: path.join(directory, `part-${String(index).padStart(3, "0")}${extension}`) }
  })
  const cores = yield* MovieInternal.defaultConcurrency
  const each = concurrency ?? Math.max(1, Math.round(cores / shares))
  const [runtime, script] = yield* Effect.sync(() => [process.execPath, process.argv[1] ?? ""] as const)
  yield* Console.error(
    `Rendering ${scene === undefined ? "" : `${scene} · `}${count} frames in ${shares} processes · ${each} at once each`,
  )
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
            `${from}:${to}`,
            "--concurrency",
            String(each),
            ...(nest === undefined ? [] : ["--nest", nest]),
            ...(scene === undefined ? [] : ["--scene", scene]),
            ...(inputFile === undefined ? [] : ["--input", inputFile]),
          ],
          { stdout: "ignore" },
        ),
      )
      const tail: Array<string> = []
      yield* child.stderr.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.runForEach((line) =>
          Effect.gen(function* () {
            tail.push(line)
            if (tail.length > 12) tail.shift()
            yield* Console.error(`${label} ${line}`)
          }),
        ),
      )
      const code = yield* child.exitCode
      if (code !== 0) {
        return yield* new CliError.UserError({
          userMessage: `Part ${index + 1} of ${shares}, frames ${from} to ${to}, failed:\n${tail.join("\n")}`,
          cause: code,
        })
      }
    }, Effect.scoped),
    { concurrency: shares, discard: true },
  )
  const [first, ...rest] = parts.map(({ file }) => file)
  if (first === undefined) return yield* new CliError.UserError({ userMessage: "Nothing to render", cause: count })
  yield* Movie.join([first, ...rest], { output, soundtrack: mixed === true ? sound : undefined })
  const finished = yield* Effect.clockWith((clock) => clock.currentTimeMillis)
  yield* say({ output, seconds: (finished - started) / 1000, processes: shares }, [
    `Wrote ${output} · ${seconds(finished - started)} in ${shares} processes`,
  ])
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
        Effect.gen(function* () {
          const prepared = yield* prepare(composition, input, nest)
          const span = Option.isSome(range) ? yield* Position.toSpan(range.value, prepared.video.fps) : undefined
          const selected = yield* MovieInternal.select(prepared, { scene: Option.getOrUndefined(scene), span })
          return { prepared, selected, span }
        }),
      )
      const { width, height, fps, durationInFrames } = prepared.video
      const count = selected?.durationInFrames ?? durationInFrames
      const named = Option.getOrUndefined(scene)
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
        })
      }
      const parallel = Option.getOrUndefined(concurrency) ?? (yield* MovieInternal.defaultConcurrency)
      const { backend } = yield* Rasterizer.Rasterizer
      yield* Console.error(
        `Rendering ${named === undefined ? "" : `${named} · `}${count} frames · ${width}×${height} at ${Rate.format(fps)} · ${backend} · ${parallel} at once`,
      )
      // Movie.render, with a line a second of film on how far it's got.
      const selection = { scene: named, span }
      const stages = yield* Ref.make({ sceneMs: 0, rasterMs: 0 })
      const [wallTime, encoder] = yield* Effect.timed(
        Movie.frames(prepared, {
          ...selection,
          concurrency: parallel,
          transparent: MovieInternal.transparent(MovieInternal.formatOf(output) ?? "mp4"),
        }).pipe(
          Stream.tap(({ sceneMs, rasterMs, index, count }) =>
            Ref.update(stages, (sum) => ({ sceneMs: sum.sceneMs + sceneMs, rasterMs: sum.rasterMs + rasterMs })).pipe(
              Effect.andThen(
                // A line a second of film: on the last frame that starts in it, at 30000/1001 too.
                index + 1 === count || secondOf(index + 1, fps) > secondOf(index, fps)
                  ? Console.error(`Prepared ${index + 1}/${count} frames for FFmpeg`)
                  : Effect.void,
              ),
            ),
          ),
          Stream.run(Movie.sink(prepared, { ...selection, output, audio: !silent })),
        ),
      )
      const result = { ...(yield* Ref.get(stages)), wallMs: Duration.toMillis(wallTime), encoder }
      const prepMs = Duration.toMillis(prepTime)
      const rss = yield* peakRssMiB
      yield* say(
        {
          output,
          seconds: (prepMs + result.wallMs) / 1000,
          prepareSeconds: prepMs / 1000,
          sceneSeconds: result.sceneMs / 1000,
          rasterSeconds: result.rasterMs / 1000,
          ...(result.encoder === undefined ? {} : { ffmpeg: result.encoder }),
          peakRssMiB: rss,
        },
        [
          `Wrote ${output} · ${seconds(prepMs + result.wallMs)} total`,
          `Prepare ${seconds(prepMs)} · scene ${seconds(result.sceneMs)} · raster ${seconds(result.rasterMs)}`,
          ...(result.encoder === undefined
            ? []
            : [
                `FFmpeg ${result.encoder.cpuSeconds.toFixed(3)}s CPU · ${result.encoder.wallSeconds.toFixed(3)}s wall (includes input wait)`,
              ]),
          `Bun peak RSS: ${rss.toFixed(1)} MiB`,
        ],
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
      const prepared = yield* prepare(composition, input, nest)
      const fs = yield* FileSystem.FileSystem
      // The same cues the film burns in, lingering as long.
      const cues = prepared.captions
      const { fps } = prepared.video
      const text = /\.vtt$/i.test(output) ? Captions.toVtt(cues, fps) : Captions.toSrt(cues, fps)
      yield* Output.publish(output, (temporary) => fs.writeFileString(temporary, text))
      yield* say({ output, captions: cues.length }, [
        `Wrote ${output} · ${cues.length} captions`,
        ...(prepared.layout === undefined
          ? ["It's drawn frame by frame, so it has none: captions come from the lines a film's voices say"]
          : []),
      ])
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
      const prepared = yield* prepare(composition, input, nest)
      // The words too, when a model that hears is installed.
      const hearing = yield* SpeechInstall.hearingInstalled
      const transcriber = yield* Effect.serviceOption(Speech.Transcriber)
      const transcribe = hearing && Option.isSome(transcriber) ? transcriber.value.transcribe : undefined
      if (transcribe !== undefined && !json) yield* Console.error(`Listening with ${SpeechInstall.hearing.title}…`)
      const heard = yield* Movie.listen(prepared, {
        ...(Option.isSome(scene) ? { scene: scene.value } : {}),
        ...(Option.isSome(range) ? { span: yield* Position.toSpan(range.value, prepared.video.fps) } : {}),
        ...(transcribe === undefined ? {} : { transcribe }),
      })
      const { fps } = prepared.video
      yield* say(heard, [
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
          const misheard = line.transcript !== undefined && (line.understood ?? 1) < 1 ? `  → "${line.transcript}"` : ""
          return `${range} ${margin}${mark}  ${who}${line.text.replaceAll("\n", " / ")}${misheard}`
        }),
        ...(heard.warnings.length > 0 ? ["\nWarnings"] : []),
        ...heard.warnings.map(
          (warning) =>
            `${`frame ${warning.frame}`.padEnd(14)} ${(warning.frame / fps).toFixed(1).padStart(6)}s  ${warning.message}`,
        ),
        ...(transcribe === undefined
          ? [
              `\nTo check the words too, install a model that hears: corte install hearing (${megabytes(SpeechInstall.hearing.size)})`,
            ]
          : []),
      ])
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
      const prepared = yield* prepare(composition, input, nest)
      const { fps } = prepared.video
      const report = yield* Check.check(prepared, Option.isSome(margin) ? { safeArea: margin.value } : {})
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
      if (found === 0) return yield* say(report, lines)
      const message = `${found} ${found === 1 ? "thing" : "things"} to fix: declare what's named, fix the frames that fail, and make what overflows fit`
      if (yield* Json) yield* Console.log(JSON.stringify({ ok: false, code: "check_failed", message, ...report }))
      else for (const line of lines) yield* Console.log(line)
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

const cli = Command.make("corte").pipe(
  Command.withDescription("Render TypeScript compositions with Effect UI"),
  Command.withSubcommands([
    frame,
    inspect,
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
  // A film's voices say their lines on this machine, and heard by corte listen; nothing
  // loads until a line is said or heard. The GPU opens when a source first draws on it.
  Effect.provide([Speech.layer(), Speech.transcriber, Pixels.Gpu.layer]),
  Effect.provide([BunServices.layer, BunCrypto.layerDigest, FetchHttpClient.layer]),
)

BunRuntime.runMain(cli)
