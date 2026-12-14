import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Formatter from "effect/Formatter"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as Rate from "../time/rate.ts"
import { InvalidValueError, Spoken } from "./timing.ts"
import * as Moment from "../moment.ts"

/**
 * The timeline waited on something film time can't move, and nothing in it was left to move time:
 * something outside the film, such as a file, a request or a promise, or something in it that never
 * happens, such as a `Deferred` nothing completes or `Effect.never`. `shot` is the key of the shot
 * still running it waited in, if any; a shot's own errors call it `key`. Film time doesn't wait on
 * the real world, and a layout may run the timeline more than once, so what the timeline reads from
 * outside is prepared before it: in a Layer given with `Film.provide`, built once, whose
 * service the timeline reads.
 *
 * @category errors
 */
export class WaitsOutsideError extends Schema.TaggedError<WaitsOutsideError>("corte/Film/WaitsOutsideError")(
  "WaitsOutsideError",
  { at: Moment.Moment, shot: Schema.optionalKey(Schema.String) },
) {
  override get message(): string {
    const where = this.shot === undefined ? "" : `In the shot "${this.shot}", `
    const when = `${where}at ${Moment.toSeconds(this.at)} s`
    return `${when.charAt(0).toUpperCase()}${when.slice(1)} the timeline waits on something film time can't move: something outside the film, such as a file, a request or a promise, or something in it that never happens, such as a Deferred nothing completes or Effect.never. Prepare what it reads from outside before the film: build it in a Layer given with Film.provide, which runs once, before film time starts, and read its service in the timeline`
  }
}

/**
 * The timeline waited forever: an infinite `Duration`, or one past what a moment holds.
 *
 * @category errors
 */
export class WaitsForeverError extends Schema.TaggedError<WaitsForeverError>("corte/Film/WaitsForeverError")(
  "WaitsForeverError",
  { at: Moment.Moment },
) {
  override get message(): string {
    return `At ${Moment.toSeconds(this.at)} s the timeline waits forever: an infinite Duration, or a tempo that isn't one`
  }
}

/**
 * The timeline was still running at the longest a film lays out, six hours.
 *
 * @category errors
 */
export class TooLongError extends Schema.TaggedError<TooLongError>("corte/Film/TooLongError")("TooLongError", {
  at: Moment.Moment,
}) {
  override get message(): string {
    return `The timeline is still running at ${Moment.toSeconds(this.at)} s, the longest a film lays out: a loop that never ends?`
  }
}

/**
 * The timeline kept working at one moment without letting time move: a loop that never waits.
 *
 * @category errors
 */
export class StuckError extends Schema.TaggedError<StuckError>("corte/Film/StuckError")("StuckError", {
  at: Moment.Moment,
}) {
  override get message(): string {
    return `At ${Moment.toSeconds(this.at)} s the timeline keeps working without letting time move: a loop whose every pass waits no time?`
  }
}

/**
 * The timeline interrupted itself, as with `Effect.interrupt`: a film ends when its timeline
 * returns.
 *
 * @category errors
 */
export class InterruptedError extends Schema.TaggedError<InterruptedError>("corte/Film/InterruptedError")(
  "InterruptedError",
  {},
) {
  override get message(): string {
    return "The timeline interrupted itself: a film ends when its timeline returns"
  }
}

/**
 * Two shots were on screen at once: one inside another, or two started together.
 *
 * @category errors
 */
export class ShotsOverlapError extends Schema.TaggedError<ShotsOverlapError>("corte/Film/ShotsOverlapError")(
  "ShotsOverlapError",
  { first: Schema.String, second: Schema.String },
) {
  override get message(): string {
    return `The shots "${this.first}" and "${this.second}" overlap: a shot inside another, or two started together`
  }
}

/**
 * A stretch of the film had no shot on screen.
 *
 * @category errors
 */
export class NoPictureError extends Schema.TaggedError<NoPictureError>("corte/Film/NoPictureError")("NoPictureError", {
  from: Moment.Moment,
  to: Moment.Moment,
}) {
  override get message(): string {
    return `Nothing is on screen from ${Moment.toSeconds(this.from)} s to ${Moment.toSeconds(this.to)} s`
  }
}

/**
 * A shot's program ended where it started, so the shot lasts no time.
 *
 * @category errors
 */
export class EmptyShotError extends Schema.TaggedError<EmptyShotError>("corte/Film/EmptyShotError")("EmptyShotError", {
  key: Schema.String,
}) {
  override get message(): string {
    return `The shot "${this.key}" lasts no time: its program ended where it started`
  }
}

/**
 * Two shots had one key: give each a key of its own with `{ key }`.
 *
 * @category errors
 */
export class DuplicateShotError extends Schema.TaggedError<DuplicateShotError>("corte/Film/DuplicateShotError")(
  "DuplicateShotError",
  { key: Schema.String },
) {
  override get message(): string {
    return `Two shots have the key "${this.key}": give each a key of its own`
  }
}

/**
 * Two different views, keys or sounds had one name, or a sound had the name of a video whose sound
 * `Footage.play` plays: the film finds each by its name.
 *
 * @category errors
 */
export class DuplicateNameError extends Schema.TaggedError<DuplicateNameError>("corte/Film/DuplicateNameError")(
  "DuplicateNameError",
  {
    kind: Schema.Literals(["view", "key", "sound", "voice", "group", "footage", "nest", "transition"]),
    named: Schema.String,
  },
) {
  override get message(): string {
    if (this.kind === "nest") {
      return `A nest is named "${this.named}", as another nest, a video or a sound of the film is: Footage.play finds each by its name, so give the nest a name of its own`
    }
    if (this.kind === "footage") {
      return `A sound and a video are both named "${this.named}": a video's sound, played by Footage.play, goes by the video's name, so give the sound another name, or play the video's sound with Footage.play alone`
    }
    const advice =
      this.kind === "sound"
        ? "so make each once, as a value, and make sounds that differ by a value with Sound.make(name, { args }, …), which gives the same args the same sound"
        : "so make each once and give it a name of its own"
    return `Two different ${this.kind}s are named "${this.named}": the film finds each by its name, ${advice}`
  }
}

/**
 * A shot that needs what its program returns, its view's props or the value it shares, was cut
 * short from outside, by a race or a timeout, at `at`, before its program returned it.
 *
 * @category errors
 */
export class ShotCutShortError extends Schema.TaggedError<ShotCutShortError>("corte/Film/ShotCutShortError")(
  "ShotCutShortError",
  { key: Schema.String, at: Moment.Moment },
) {
  override get message(): string {
    return `The shot "${this.key}" was cut short at ${secondsAt(this.at)}, before its program returned what its view needs: its props, or the value it shares. Race inside its program and return them after, or return them first and give the shot a length to hold them to`
  }
}

/**
 * A shot given an exact `length` whose program ran past it: it would have moved every cut after it.
 * `lines` are the lines its program waited on that ended past its length. With `running`, its program
 * was still running at `end`, when the timeline stopped: it never ends.
 *
 * @category errors
 */
export class ShotOverrunError extends Schema.TaggedError<ShotOverrunError>("corte/Film/ShotOverrunError")(
  "ShotOverrunError",
  {
    key: Schema.String,
    length: Schema.Duration,
    start: Moment.Moment,
    end: Moment.Moment,
    lines: Schema.Array(
      Schema.Struct({ voice: Spoken.fields.voice, text: Spoken.fields.text, end: Spoken.fields.end }),
    ),
    running: Schema.optionalKey(Schema.Boolean),
  },
) {
  override get message(): string {
    const ran = Moment.distance(this.start, this.end)
    const over = Duration.subtract(ran, this.length)
    const lines = this.lines.map(({ voice, text, end }) => `"${voice}" says "${text}" to ${secondsAt(end)}`)
    const exactly = `The shot "${this.key}" lasts exactly ${seconds(this.length)}, to ${secondsAt(Moment.add(this.start, this.length))}`
    if (this.running === true) {
      return `${exactly}, but its program was still running at ${secondsAt(this.end)}, when the timeline stopped: it never ends. End it inside the program, as Effect.race with Film.until does, or start what never ends outside the shot`
    }
    return (
      `${exactly}, but its program ran ${seconds(ran)}, to ${secondsAt(this.end)}: ${seconds(over)} over` +
      (lines.length === 0 ? "" : `. Past its length, ${lines.join(", and ")}`) +
      `. Shorten what it does, cut it short inside its program, as Effect.race with Film.until does, or give it length: { atLeast } to let it run on and move the cuts after it`
    )
  }
}

/**
 * A shot that needs what its program returns, its view's props or the value it shares, failed, and
 * the failure was recovered, before its program returned it.
 *
 * @category errors
 */
export class ShotFailedError extends Schema.TaggedError<ShotFailedError>("corte/Film/ShotFailedError")(
  "ShotFailedError",
  { key: Schema.String },
) {
  override get message(): string {
    return `The shot "${this.key}" failed before its program returned what its view needs: its props, or the value it shares`
  }
}

/**
 * A shot was still running when the timeline returned: one forked and never waited for.
 *
 * @category errors
 */
export class ShotUnfinishedError extends Schema.TaggedError<ShotUnfinishedError>("corte/Film/ShotUnfinishedError")(
  "ShotUnfinishedError",
  { key: Schema.String },
) {
  override get message(): string {
    return `The shot "${this.key}" was still running when the timeline returned: wait for it, or start it in the timeline's own flow`
  }
}

/**
 * The first shot entered with a transition, with no shot before it to enter over.
 *
 * @category errors
 */
export class NothingToTransitionFromError extends Schema.TaggedError<NothingToTransitionFromError>(
  "corte/Film/NothingToTransitionFromError",
)("NothingToTransitionFromError", { key: Schema.String }) {
  override get message(): string {
    return `The shot "${this.key}" enters with a transition, and it's the first: there's nothing to enter over`
  }
}

/**
 * A shot is too short for its transitions. Each transition spans the cut, with an odd frame
 * going to the incoming shot. Together the two shares exceed the shot's length. `key` is that shot,
 * `next` the one whose entrance it also covers. A film checks it again on its frames, where a shot
 * lasts from the frame its start falls in to the one the next shot's does, a little less than it was
 * laid out at times: `length` is then how long it's on screen.
 *
 * @category errors
 */
export class TransitionTooLongError extends Schema.TaggedError<TransitionTooLongError>(
  "corte/Film/TransitionTooLongError",
)("TransitionTooLongError", {
  key: Schema.String,
  /** How long the shot lasts. */
  length: Schema.Duration,
  /** Its share of its own entrance: zero when it cuts in. */
  entering: Schema.Duration,
  /** Its share of the next shot's entrance: zero when the next one cuts in, or there is none. */
  leaving: Schema.Duration,
  next: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    const parts = [
      ...(Duration.isZero(this.entering) ? [] : [`its entrance takes ${seconds(this.entering)}`]),
      ...(Duration.isZero(this.leaving)
        ? []
        : [`the entrance of "${this.next ?? "the next shot"}" takes ${seconds(this.leaving)}`]),
    ]
    return `The shot "${this.key}" lasts ${seconds(this.length)}, and its transitions take ${seconds(Duration.sum(this.entering, this.leaving))} of it: ${parts.join(", and ")}. Make the shot longer or shorten a transition`
  }
}

/**
 * A voice failed to supply playable takes. `voice` is its key and `lines` the words it
 * was asked to say. `cause` is the original error from the cast, or an error describing
 * a missing or invalid take. Narrow it before reading provider-specific fields.
 *
 * @category errors
 */
export class UnsaidError extends Schema.TaggedError<UnsaidError>("corte/Film/UnsaidError")("UnsaidError", {
  voice: Schema.String,
  lines: Schema.Array(Schema.String),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    const [first] = this.lines
    const what = this.lines.length === 1 && first !== undefined ? `"${first}"` : `its ${this.lines.length} lines`
    const cause = this.cause
    const reason =
      Predicate.hasProperty(cause, "message") && typeof cause.message === "string"
        ? cause.message
        : typeof cause === "string"
          ? cause
          : Formatter.format(cause)
    return `"${this.voice}" couldn't say ${what}: ${reason}`
  }
}

/**
 * Every run of the timeline met lines it had no takes for, as many runs as a layout makes. A line's
 * length is known once it's said, so the layout runs again with its take: a line whose text depends
 * on how long others last can keep asking for new ones.
 *
 * @category errors
 */
export class TakesKeepChangingError extends Schema.TaggedError<TakesKeepChangingError>(
  "corte/Film/TakesKeepChangingError",
)("TakesKeepChangingError", { runs: Schema.Int, lines: Schema.Array(Schema.String) }) {
  override get message(): string {
    const said = this.lines
      .slice(0, 3)
      .map((line) => `"${line}"`)
      .join(", ")
    return `Each of the timeline's ${this.runs} runs met lines it had no take for, the last ${said}${this.lines.length > 3 ? ", …" : ""}: what a line says mustn't change from one run to the next, as it does when it depends on how long other lines last`
  }
}

export const seconds = (span: Duration.Duration) => {
  const count = Number(Duration.toSeconds(span).toFixed(3))
  return `${count} ${count === 1 ? "second" : "seconds"}`
}

// A moment as an error says it: seconds into the film, to the millisecond.
export const secondsAt = (moment: Moment.Moment) => `${Number(Moment.toSeconds(moment).toFixed(3))} s`

/**
 * A film's timeline put no shot on screen: a film lasts as long as its picture, so a timeline with
 * no shot isn't one.
 *
 * @category errors
 */
export class NoShotsError extends Schema.TaggedError<NoShotsError>("corte/Film/NoShotsError")("NoShotsError", {}) {
  override get message(): string {
    return "The timeline put no shot on screen: a film lasts as long as its picture, so start one with Film.shot"
  }
}

/**
 * Why a film can't be laid out.
 *
 * @category errors
 */
const LayoutReason = Schema.Union([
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
  InvalidValueError,
  NothingToTransitionFromError,
  TransitionTooLongError,
  NoShotsError,
  UnsaidError,
  TakesKeepChangingError,
])

/**
 * Why a film can't be laid out, or one of its nests: `nest` is then the nest's name, as `Film.nest`
 * was given it, and the moments `reason` holds are the nest's own, from its zero, not the film's.
 *
 * It's found before any frame is drawn, and its `reason` is an error of its own that names the
 * shot: a stretch with nothing on screen (`NoPictureError`), two shots at once
 * (`ShotsOverlapError`), a shot of no time (`EmptyShotError`), a program that runs past its shot's
 * `length` (`ShotOverrunError`), transitions that take more of a shot than it lasts
 * (`TransitionTooLongError`), a timeline that waits on the world outside or forever
 * (`WaitsOutsideError`, `WaitsForeverError`), a value the film can't keep that the timeline didn't
 * catch (`Film.InvalidValueError`), and the others `reason` lists. Every command that takes the
 * film fails with it, its message saying what to change.
 *
 * @category errors
 */
export class LayoutError extends Schema.TaggedError<LayoutError>("corte/Film/LayoutError")("LayoutError", {
  reason: LayoutReason,
  /** The nest that can't be laid out, when it's a nest and not the film. */
  nest: Schema.optionalKey(Schema.String),
}) {
  override readonly cause = this.reason

  override get message(): string {
    const why = this.reason.message
    if (this.nest === undefined) return why
    return this.reason._tag === "WaitsOutsideError"
      ? `The nest "${this.nest}" can't be laid out: ${why}. A nest is laid out whole where Film.nest is called, before the film goes on, so it can't wait on the film's timeline either: pass it what it needs as a value`
      : `The nest "${this.nest}" can't be laid out: ${why}`
  }
}

export const fail = (reason: LayoutError["reason"]) => Effect.fail(new LayoutError({ reason }))

/**
 * A shot no frame shows: the next shot starts in the frame it starts in, at the film's frame rate,
 * and a frame shows the last shot to start in it.
 *
 * @category errors
 */
export class ShotBetweenFramesError extends Schema.TaggedError<ShotBetweenFramesError>(
  "corte/Film/ShotBetweenFramesError",
)("ShotBetweenFramesError", { key: Schema.String, length: Schema.Duration, fps: Moment.FrameRate }) {
  override get message(): string {
    return `The shot "${this.key}" lasts ${seconds(this.length)}, and the next one starts in the same frame at ${Rate.format(this.fps)}, so it's never on screen: make it last at least a frame, ${Rate.frameLength(this.fps)}, or leave it out`
  }
}
