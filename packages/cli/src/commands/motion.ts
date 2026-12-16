import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Film from "@corte/core/Film"
import * as MovieInternal from "@corte/core/internal/movie"
import * as Output from "@corte/core/internal/output"
import * as Drawings from "@corte/core/internal/drawings"
import * as Shots from "@corte/core/internal/shots"
import * as Still from "@corte/core/internal/still"
import * as Focus from "../reading/focus.ts"
import * as Motion from "../reading/motion.ts"
import { answer, near, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Position from "../reading/position.ts"
import { namedShot, range, sourceArgs, stillPath } from "../flags.ts"
import { canvasFor, meantAt, prepare } from "../film.ts"
import { stillFacts, stillOf } from "../still.ts"

const sameBox = (a: Motion.Sample["box"], b: Motion.Sample["box"]) =>
  a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom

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
    shot: namedShot,
    range,
    every,
    output: stillPath.pipe(
      Flag.withDescription(
        "Also draw each view's drawings one over another, as an onion skin, the later the stronger, with their paths, over the run's first frame, dimmed, to this picture: .png, .jpg or .webp",
      ),
      Flag.optional,
    ),
  },
  Effect.fn("CLI.motion")(
    function* ({ film, input, nest, view, shot: named, range, every, output }) {
      const file = yield* near(film)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(film, input, nest))
      const { fps, width, height, durationInFrames } = prepared.video
      const span = Option.isSome(range) ? yield* Position.toSpan(range.value, fps) : undefined
      const selected = yield* MovieInternal.select(prepared, { shot: Option.getOrUndefined(named), span })
      const startFrame = selected?.startFrame ?? Film.FrameIndex.make(0)
      const endFrame = startFrame + (selected?.durationInFrames ?? durationInFrames)
      const names = [...new Set(view.split(",").map((name) => name.trim()))].filter((name) => name !== "")
      const indices = Array.from(
        { length: Math.ceil((endFrame - startFrame) / every) },
        (_, at) => startFrame + at * every,
      )
      // Where every view lands on each frame looked at, what it draws there, and the shot it's in.
      const frames = yield* Monitor.spinning(
        `following ${names.join(", ")} over ${indices.length} frames`,
        Effect.forEach(indices, (index) =>
          Effect.map(Drawings.inspect(prepared, Film.FrameIndex.make(index)), ({ views, drawings }): Motion.Frame => ({
            frame: index,
            shot: Shots.shotAt(prepared.shots, index)?.key,
            // What it draws, only for the views followed: the rest are named, should one be missing.
            instances: views.map((view) =>
              names.includes(view.name)
                ? { ...Focus.rounded(view), drawing: drawings.get(view.instance) }
                : Focus.rounded(view),
            ),
          })),
        ),
      )
      // Where each shot starts, from the film's shots rather than the samples: exact however sparse.
      const cuts = Motion.cutsOf(prepared.shots, startFrame, endFrame)
      const motions = names.map((name) => Motion.analyze(name, frames, cuts, { width, height, fps }))
      const missing = motions.flatMap(({ view: name, drawn }) => (drawn === 0 ? [name] : []))
      if (missing.length > 0) {
        const drawn = [...new Set(frames.flatMap(({ instances }) => instances.map(({ view: name }) => name)))]
        return yield* new Motion.MotionError({ missing, startFrame, endFrame, drawn })
      }
      const coverage = { startFrame, endFrame, every, sampled: frames.length }
      // The drawings and paths over the run's first frame, when asked for.
      const { shown, warnings: thinned } = Motion.shownOf(motions)
      const drawn = Option.isNone(output)
        ? undefined
        : yield* Effect.gen(function* () {
            const still = yield* stillOf(output.value, Option.none())
            const reference = yield* prepared.sceneAt(startFrame)
            // Each drawing shown, alone on the frame it starts on: the instance of its view drawn
            // where the drawing is, found again on a frame inspected again.
            const starts = [
              ...new Set(
                shown.flatMap(
                  ({ motion, path, drawing }) => motions[motion]?.paths[path]?.drawings[drawing]?.startFrame ?? [],
                ),
              ),
            ]
            const inspected = new Map(
              yield* Monitor.spinning(
                `drawing ${shown.length} drawings`,
                Effect.forEach(starts, (frame) =>
                  Effect.map(
                    Drawings.inspect(prepared, Film.FrameIndex.make(frame)),
                    (found) => [frame, found] as const,
                  ),
                ),
              ),
            )
            const ghosts = shown.flatMap((each): ReadonlyArray<Motion.Ghost> => {
              const motion = motions[each.motion]
              const drawing = motion?.paths[each.path]?.drawings[each.drawing]
              const found = drawing === undefined ? undefined : inspected.get(drawing.startFrame)
              if (motion === undefined || drawing === undefined || found === undefined) return []
              const view = found.views.find(
                (view) => view.name === motion.view && sameBox(Focus.rounded(view).box, drawing.box),
              )
              const nodes = view === undefined ? undefined : found.drawings.get(view.instance)
              return nodes === undefined ? [] : [{ ...each, frame: Drawings.only(found.scene, new Set(nodes)) }]
            })
            const picture = Motion.trail(reference, motions, ghosts, {
              labeled: prepared.assets.fonts.defaultFamily !== undefined,
            })
            const canvas = yield* canvasFor(prepared.assets, picture)
            const done = yield* Monitor.spinning(
              "drawing the paths",
              Still.draw(canvas, picture, still.format, still.quality).pipe(
                Effect.catchTag(["TextWithoutFontError", "FrameLayoutError"], (error) =>
                  Effect.fail(error.inFrame(startFrame)),
                ),
              ),
            )
            const fs = yield* FileSystem.FileSystem
            yield* Output.publish(output.value, (path) => fs.writeFile(path, done.bytes))
            return { output: output.value, ...stillFacts(still.format, done), drawn: done }
          })
      const warnings = [
        ...Motion.warningsOf(every),
        ...(drawn === undefined ? [] : thinned),
        ...(drawn?.warnings ?? []),
      ]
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
          ...(drawn === undefined ? [] : [`The drawings and paths over frame ${startFrame}: ${drawn.output}`]),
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
    (effect) => effect.pipe(Effect.scoped, meantAt, answering),
  ),
).pipe(
  Command.withDescription(
    "Follow views over a run of frames: where each was, how fast it went, where it entered, left or jumped, and its drawings, how long each is held (on ones, twos…) and how far each moves",
  ),
  Command.withExamples([
    { command: "corte motion Film.ts --view Ball --json", description: "Where the ball goes over the whole film" },
    {
      command: "corte motion Film.ts --view Hand,Glove --shot catch --range 1s:2.5s",
      description: "Two views over a second and a half of one shot",
    },
    {
      command: "corte motion Film.ts --view Ball --every 5",
      description: "Every fifth frame: quicker, and a jump is placed between two samples",
    },
    {
      command: "corte motion Film.ts --view Ball,Kite --shot sky --output out/paths.png",
      description: "Both paths drawn over the shot's first frame, to see them at a glance",
    },
    {
      command: "corte motion Film.ts --view Fox --range 1s:1.5s --output out/onion.png",
      description: "A walk on twos: its drawings one over another, as an onion skin, and how far each moves",
    },
  ]),
)
