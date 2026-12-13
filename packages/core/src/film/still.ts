import * as Span from "@corte/runtime/Span"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type * as Types from "effect/Types"
import { FrameError, type Prepared, UnknownShotError } from "./value.ts"
import * as Internal from "./definition.ts"
import { findNest, outsideShot } from "./shots.ts"
import type { FramedLayout } from "./cut.ts"
import { pickShot } from "./timing.ts"
import * as Moment from "../moment.ts"
import type * as Scene from "../scene.ts"
import type { SceneTreeError } from "../effect-ui/renderer.ts"
import type { Picture } from "./picture.ts"

/**
 * A shot of a prepared film, alone, as the film draws it `at` into the shot: its view under the
 * moment, the fonts and the cut the film gives it on that frame, and the value its shot shares, with
 * no transition and no caption over it, a frame as `sceneAt` gives one. Use `at: "1 frame"`
 * for its second frame. `at` counts from the shot's start, its first frame by default,
 * as `corte frame Film.ts --shot Night --at 0.5s` does.
 * The shot is the one keyed `key`, by default the view's
 * name, as `Film.shot` keys it and `--shot` finds it, or, with no key asked and none keyed by the
 * view's name, the view's first, as `Cut.find` finds it. A nest's shots are its own: draw one from
 * the nest `Film.nestOf` gives. When the film has no such shot, or `at` is before the shot or past
 * it, a `Film.FrameError` says so.
 *
 * ```ts
 * import { Film, Video } from "corte-video"
 * import { Effect, Schema } from "effect"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   props: Schema.Struct({ text: Schema.String }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const { text } = h.props
 *     return h.label.children(`${text} ${Video.frame(h.reads.time)}`)
 *   },
 * })
 *
 * const film = Film.make({
 *   video: { width: 320, height: 80, fps: 30 },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       yield* Film.shot(Title, Effect.as(Effect.sleep("1 second"), { text: "Day" }))
 *       yield* Film.shot(Title, Effect.as(Effect.sleep("1 second"), { text: "Night" }), { key: "night" })
 *     }),
 * })
 *
 * // "Night 15": the night half a second in, as the film draws it.
 * export const check = Effect.gen(function* () {
 *   const prepared = yield* Film.prepare(film)
 *   return yield* Film.still(prepared, Title, { key: "night", at: "0.5 seconds" })
 * })
 * ```
 *
 * @category shots
 */
export const still = <E>(
  prepared: Prepared<E>,
  view: { readonly definition: { readonly name: string } },
  options: { readonly at?: Moment.PictureSpan | undefined; readonly key?: string | undefined } = {},
): Effect.Effect<Scene.Frame, E | FrameError> =>
  Effect.suspend(() => prepared[Internal.StillId](view.definition.name, options.key, options.at ?? Duration.zero)).pipe(
    Effect.withSpan("Film.still"),
  )

/**
 * A nest the prepared film lays out, by the name `Film.nest` gave it, prepared on its own as a film
 * is: its cut at its size, in its own time, with its own shots, its sound, its captions and what its
 * layout found likely wrong on its own frames. Whatever takes a prepared film takes it: `Film.still`
 * draws one of its shots, `Movie.render` renders it alone, as `--nest` does for every command. Its
 * captions are drawn once over the whole film.
 *
 * The root knows every nest the film defines, including unused ones. From a nest, ask for any
 * nest it plays, directly or through other nests. Each name identifies one prepared cut, even
 * when several edits play it at different rates. An unknown name fails with a `Film.FrameError`
 * whose `UnknownNestError` lists the names available from here.
 *
 * ```ts
 * import { Film, Video } from "corte-video"
 * import { Effect } from "effect"
 *
 * const Goal = Video.view({ name: "Goal", view: (h) => h.group() })
 *
 * declare const film: Film.Film
 *
 * // The goal in the replay, half a second in, at the replay's size.
 * export const check = Effect.gen(function* () {
 *   const prepared = yield* Film.prepare(film)
 *   const highlights = yield* Film.nestOf(prepared, "highlights")
 *   const replay = yield* Film.nestOf(highlights, "replay")
 *   return yield* Film.still(replay, Goal, { at: "0.5 seconds" })
 * })
 * ```
 *
 * @category shots
 */
export const nestOf = <E>(
  prepared: Prepared<E>,
  name: string,
): Effect.Effect<Prepared<E>, Types.NarrowReason<FrameError, "UnknownNestError">> =>
  findNest(prepared, name).pipe(Effect.withSpan("Film.nestOf"))

// The nests that have a shot of the view `name`, keyed `key` when asked: where to look for one a
// picture doesn't have.
const withShot = (layout: FramedLayout, name: string, key: string | undefined) => {
  const holding = [...layout.nests].flatMap(([nest, { timing }]) =>
    pickShot(timing.shots, name, key) === undefined ? [] : [nest],
  )
  return holding.length === 0 ? {} : { nests: holding }
}
// One shot of a picture alone, on the frame that shows it there.
export const stillOf =
  (
    { timing: { shots: ordered }, shots, drawShot }: Picture,
    layout: FramedLayout,
    fps: Moment.FrameRate,
  ): Prepared<SceneTreeError>[typeof Internal.StillId] =>
  (name, key, at) => {
    const picked = pickShot(ordered, name, key)
    const placed = picked === undefined ? undefined : shots[ordered.indexOf(picked)]
    if (placed === undefined) {
      return Effect.fail(
        new FrameError({
          reason: new UnknownShotError({
            asked: { _tag: "View", view: name, ...(key === undefined ? {} : { key }) },
            shots: ordered.map((shot) => ({ key: shot.key, view: shot.view })),
            ...withShot(layout, name, key),
          }),
        }),
      )
    }
    // A span no moment holds, as an infinite one, is past every frame of the shot.
    const frame =
      Span.frames(at) ??
      Option.match(Moment.make(Span.durationOf(at, "Film.still's `at`")), {
        onNone: () => Number.MAX_SAFE_INTEGER,
        onSome: (moment) => Moment.toFrame(moment, fps),
      })
    if (frame < 0 || frame >= placed.shot.durationInFrames) {
      return Effect.fail(new FrameError({ reason: outsideShot(placed.shot, frame) }))
    }
    return drawShot(placed, placed.shot.startFrame + frame)
  }
