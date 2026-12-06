import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Composition from "@corte/core/Composition"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Output from "@corte/core/internal/output"
import * as Rasterizer from "@corte/core/Rasterizer"
import * as Layout from "@corte/core/internal/layout"
import * as Svg from "@corte/core/internal/svg"
import * as Still from "@corte/core/internal/still"
import * as Focus from "../reading/focus.ts"
import * as Motion from "../reading/motion.ts"
import { answer, near, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Position from "../reading/position.ts"
import { backend, namedScene, range, sourceArgs, stillPath } from "../flags.ts"
import { meantAt, prepare, rasterizer } from "../film.ts"
import { stillFacts, stillOf } from "../still.ts"

const motionViews = Flag.String("view").pipe(
  Flag.withSchema(Schema.String.check(Schema.isPattern(/[^,\s]/, { message: "Name a view to follow: --view Ball" }))),
  Flag.withDescription("The views to follow, comma separated (Ball,Kite), by the names they were made with"),
)
const every = Flag.Int("every").pipe(
  Flag.withSchema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  Flag.withDescription("Look at every this many frames: 1, every frame, catches every jump; more is quicker"),
  Flag.withDefault(1),
)

export const motion = Command.make(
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
            instances: Focus.instances(Svg.layout(picture, prepared.assets.fonts, Layout.sizesOf(prepared.assets))),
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
                Effect.catchTag(["OutOfReachError", "TextWithoutFontError", "FrameLayoutError"], (error) =>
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
