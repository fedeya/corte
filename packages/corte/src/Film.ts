import * as Core from "@corte/core/Film"
import { provider } from "../internal/fonts.ts"

export {
  Change,
  decodeInput,
  DuplicateNameError,
  DuplicateShotError,
  EmptyShotError,
  entry,
  type Entry,
  type Error,
  type Film,
  format,
  Format,
  FrameError,
  FrameIndex,
  FrameOutOfRangeError,
  InterruptedError,
  InvalidValueError,
  isEntry,
  isFilm,
  isNest,
  layout,
  type Layout,
  LayoutError,
  type Needs,
  nest,
  type Nest,
  NestInsideItselfError,
  nestOf,
  type NestOptions,
  NoPictureError,
  NoProps,
  NoShotsError,
  NothingToTransitionFromError,
  now,
  type Options,
  OutsideShotError,
  overlay,
  Overlay,
  type Overlaying,
  type OverlayOptions,
  Placed,
  PlacedNest,
  prepare,
  type Prepared,
  type PrepareError,
  type PrepareRequirements,
  Problem,
  type Props,
  provide,
  type Provided,
  type Services,
  shot,
  Shot,
  ShotBetweenFramesError,
  ShotCutShortError,
  ShotFailedError,
  ShotLength,
  type ShotOptions,
  ShotOverrunError,
  ShotsOverlapError,
  ShotUnfinishedError,
  type ShotValue,
  Spec,
  Spoken,
  still,
  Strip,
  StuckError,
  TakesKeepChangingError,
  Target,
  TempoChange,
  type Timeline,
  Timing,
  TooLongError,
  Transition,
  TransitionTooLongError,
  TypeId,
  UnknownNestError,
  UnknownShotError,
  type Unprovided,
  UnsaidError,
  until,
  type View,
  WaitsForeverError,
  WaitsOutsideError,
  Warning,
  type WithoutProps,
} from "@corte/core/Film"

/**
 * A film made from its timeline: it lays the timeline out when it's prepared, lasts as long as its
 * picture, draws each frame from the shot on screen then, blending two over a transition centred on
 * their cut, and plays what the timeline plays. A shot is on screen from the frame its start falls
 * in, so what starts with it is heard on its first frame. Every shot's view reads the moment, the fonts and
 * the cut (`Cut.Cut`). What the timeline needs, such as a `Tempo`, goes in `R`, for
 * `Film.provide`. The timeline can run again while the film prepares speech and the files
 * requested by `Assets.info`, `Footage.play`, `Sound.play` and `Sound.loop`. A view loads an image,
 * video or font on first use. Prepare other external data in a Layer given with `Film.provide`, built once.
 *
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Animation, Film, Moment, Sound, Tempo, Transition, Video } from "corte-video"
 *
 * const Title = Video.view({
 *   name: "Title",
 *   props: Schema.Struct({ text: Schema.String }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const { text } = h.props
 *     return h.label
 *       .geometry({ align: "center" })
 *       .style({ fontSize: 96, fill: "#FFFFFF", opacity: Animation.progress(h.reads.time, { length: "0.4 seconds" }) })
 *       .children(text)
 *   },
 * })
 *
 * const Ball = Video.view({
 *   name: "Ball",
 *   props: Schema.Struct({ drop: Moment.Moment, land: Moment.Moment }),
 *   reads: { time: Video.Time },
 *   view: (h) => {
 *     const { drop, land } = h.props
 *     const fall = Animation.progress(h.reads.time, { start: drop, end: land })
 *     return h.ellipse
 *       .geometry({ at: { x: "50%", y: 100 + 800 * fall * fall }, anchor: "center", width: 120, height: 120 })
 *       .style({ fill: "#FFFFFF" })
 *   },
 * })
 *
 * const thud = Sound.synth("thud", {
 *   length: "0.4 seconds",
 *   points: { hit: "20 millis" },
 *   render: (age) => Math.sin(2 * Math.PI * 60 * age) * Math.exp(-age * 12),
 * })
 *
 * export default Film.make({
 *   video: { width: 1920, height: 1080, fps: 30 },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       yield* Film.shot(Title, Effect.as(Tempo.next("bar"), { text: "Una pelota" }))
 *       yield* Film.shot(
 *         Ball,
 *         Effect.gen(function* () {
 *           const drop = yield* Film.now
 *           yield* Effect.sleep("0.6 seconds")
 *           yield* Sound.play(thud, { sync: "hit" })
 *           const land = yield* Film.now
 *           yield* Effect.sleep("1 second")
 *           return { drop, land }
 *         }),
 *         { transition: Transition.fade("0.4 seconds") },
 *       )
 *     }),
 * }).pipe(Film.provide(Tempo.layer({ bpm: 96 })), Film.entry)
 * ```
 *
 * A film with input. The same decoded props determine the video format and the timeline.
 * Give `video` a fixed format or a pure function that returns the width, height and frame rate.
 * Read the result with `Film.format` before preparation or `prepared.video` afterwards.
 *
 * ```ts
 * import { Film, Video } from "corte-video"
 * import { Schema } from "effect"
 *
 * const Card = Video.view({ name: "Card", view: (h) => h.group.style({ fill: "#164640" }) })
 * const film = Film.make({
 *   props: Schema.Struct({ vertical: Schema.Boolean }),
 *   video: ({ vertical }) => ({
 *     width: vertical ? 1080 : 1920,
 *     height: vertical ? 1920 : 1080,
 *     fps: 24,
 *   }),
 *   timeline: () => Film.shot(Card, { length: "2 seconds" }),
 * })
 * const portrait = Film.format(film, { vertical: true })
 * ```
 *
 * @category constructors
 */
export const make: ReturnType<typeof Core.make> = Core.make(provider)
