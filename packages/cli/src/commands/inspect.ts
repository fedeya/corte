import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Command from "effect/cli/Command"
import * as Shots from "@corte/core/internal/shots"
import * as Movie from "@corte/core/Movie"
import * as Focus from "../reading/focus.ts"
import { answer, near } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Position from "../reading/position.ts"
import { at, namedShot, sourceArgs } from "../flags.ts"
import { meantAt, prepare, withRatio } from "../film.ts"

export const inspect = Command.make(
  "inspect",
  { ...sourceArgs, at, shot: namedShot },
  Effect.fn("CLI.inspect")(
    function* ({ film, input, nest, at, shot: selection }) {
      const file = yield* near(film)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(film, input, nest))
      const selected = Option.isSome(selection) ? yield* Shots.findShot(prepared, selection.value) : undefined
      const localFrame = yield* Position.toFrame(at, prepared.video.fps)
      const index = yield* Shots.globalFrame(selected, localFrame)
      const { frame, time, scene, layout, views, errors, findings } = yield* Movie.inspect(prepared, index)
      const result = {
        frame,
        time,
        video: withRatio(prepared.video),
        scene,
        // Preserve the CLI's original JSON for paths, which have no lines to fit.
        layout: layout.map((entry) =>
          entry.kind === "TextPath" ? { ...entry, text: { ...entry.text, fits: true } } : entry,
        ),
        views: Focus.placed(views),
        ...(findings.length === 0 ? {} : { findings }),
        ...(errors.length === 0
          ? {}
          : { errors: errors.map(({ node, at, problem, detail, frame }) => ({ node, at, problem, detail, frame })) }),
        ...(selected === undefined
          ? {}
          : {
              shot: {
                key: selected.key,
                view: selected.view,
                startFrame: selected.startFrame,
                durationInFrames: selected.durationInFrames,
              },
              localFrame,
            }),
      }
      const cameras = layout.flatMap(({ node, camera }) =>
        camera === undefined
          ? []
          : [
              `${node}: camera ${camera.viewport.width}×${camera.viewport.height} · center (${camera.center.x.toFixed(2)}, ${camera.center.y.toFixed(2)}) · zoom ${camera.zoom.toFixed(4)}×`,
            ],
      )
      const unfit = [
        ...errors.map((error) => `${error.node}: ${error.message}`),
        ...findings.map(({ node, at, detail }) => `${node}: ${at}: ${detail}`),
        ...layout.flatMap(({ node, poseIssues }) => (poseIssues ?? []).map((error) => `${node}: ${error.message}`)),
        ...layout.flatMap(({ node, text }) =>
          text?.fits === false
            ? [
                `${node}: text ${JSON.stringify(text.text)} has a word wider than its box at ${text.fontSize.toFixed(1)} px`,
              ]
            : [],
        ),
      ]
      yield* answer(
        result,
        [
          `${Position.describe(index, prepared.video.fps)} · ${result.time.toFixed(3)}s · ${scene.width}×${scene.height} · scene IR v${scene.version}`,
          JSON.stringify(scene.root, null, 2),
          ...cameras,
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
          cameras,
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
