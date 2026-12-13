// A film's timeline is an ordinary Effect, run in film time: `Effect.sleep` is a pause, `yield*` is
// "then", `Effect.all` with concurrency is "together", `Effect.repeat` with a Schedule is a rhythm,
// `Effect.race` cuts on whichever comes first, and a shot is a Scope. Laying it out runs it,
// synchronously, on a clock only waiting moves, and records what plays when.

export {
  type Layout,
  Timing,
  Transition,
  Shot,
  ShotLength,
  Overlay,
  Placed,
  PlacedNest,
  Spoken,
  TempoChange,
  Change,
  Target,
  Strip,
  Problem,
  InvalidValueError,
} from "./film/timing.ts"
// Only `Film.layout` provides the timeline's service, so only its type is public: it's what `R` names.
export type { Timeline } from "./film/timeline.ts"
// The film as a value, preparing it and a prepared film: `Film.Film`, `Film.provide`, `Film.entry`,
// `Film.prepare`, `Film.Prepared`, `Film.FrameIndex` and the errors a frame fails with.
export * from "./film/value.ts"

export type { View } from "./film/draw.ts"
export {
  now,
  until,
  shot,
  overlay,
  type ShotOptions,
  type ShotValue,
  type WithoutProps,
  type OverlayOptions,
  type Overlaying,
} from "./film/record.ts"
export { layout, nest, type NestOptions } from "./film/layout.ts"
export { isNest, type Nest } from "./film/nest.ts"
export { make, type Needs, type Options } from "./film/make.ts"
export { still, nestOf } from "./film/still.ts"
export {
  WaitsOutsideError,
  WaitsForeverError,
  TooLongError,
  StuckError,
  InterruptedError,
  ShotsOverlapError,
  NoPictureError,
  EmptyShotError,
  DuplicateShotError,
  DuplicateNameError,
  ShotCutShortError,
  ShotOverrunError,
  ShotFailedError,
  ShotUnfinishedError,
  NothingToTransitionFromError,
  TransitionTooLongError,
  UnsaidError,
  TakesKeepChangingError,
  NoShotsError,
  LayoutError,
  ShotBetweenFramesError,
} from "./film/errors.ts"
