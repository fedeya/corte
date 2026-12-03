import type * as Component from "@effect/ui/Component"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"

interface TimedMessage<Frame, Msg> {
  readonly frame: Frame
  readonly message: Msg
}

/** What `init` and `update` return: the Model, and anything a frame can't act on. */
interface Outcome<Model> {
  readonly model: Model
  readonly commands?: ReadonlyArray<unknown> | undefined
  readonly emitted?: ReadonlyArray<unknown> | undefined
  readonly sends?: ReadonlyArray<unknown> | undefined
}

/**
 * A replayed `init` or `update` issued a Command, an event or a send, or read shared state. A frame
 * is the Model after its messages and nothing else: the export would drop what they issue, and a
 * replay has no tree to read from, so it refuses both.
 *
 * @category errors
 */
export class ReplayError extends Schema.TaggedError<ReplayError>()("ReplayError", {
  frame: Schema.Int,
  issued: Schema.Literals(["Commands", "events", "sends", "reads"]),
}) {
  override get message(): string {
    return this.issued === "reads"
      ? `Replaying frame ${this.frame} read $.reads; a recorded edit changes the Model from its message alone`
      : `Replaying frame ${this.frame} issued ${this.issued}; recorded edits may only change the Model`
  }
}

// What a replayed `update` reads as `$.reads`: nothing. Reading any of it stops the replay.
class ReadInReplay extends Schema.TaggedError<ReadInReplay>()("ReadInReplay", {}) {}
const noReads: Component.SharedRecord = new Proxy(
  {},
  {
    get: (_, key) => {
      if (typeof key === "symbol") return undefined
      throw new ReadInReplay()
    },
  },
)

const replayed = <Model>(frame: number, update: () => Outcome<Model>) =>
  Effect.sync(update).pipe(
    Effect.catchDefect((defect) =>
      Schema.is(ReadInReplay)(defect) ? Effect.fail(new ReplayError({ frame, issued: "reads" })) : Effect.die(defect),
    ),
    Effect.flatMap((outcome) => check(frame, outcome)),
  )

const check = <Model>(frame: number, outcome: Outcome<Model>) =>
  (outcome.commands?.length ?? 0) > 0
    ? Effect.fail(new ReplayError({ frame, issued: "Commands" }))
    : (outcome.emitted?.length ?? 0) > 0
      ? Effect.fail(new ReplayError({ frame, issued: "events" }))
      : (outcome.sends?.length ?? 0) > 0
        ? Effect.fail(new ReplayError({ frame, issued: "sends" }))
        : Effect.succeed(outcome.model)

/**
 * The Model at any frame: `init`, then every recorded message up to that frame, in the order they
 * were recorded. A recording holds what changed the Model, such as an edit; the frame isn't one of
 * them. Whoever draws decides it, so the component takes it as a prop, or reads it from `Video.Time`.
 * Pass a component made with `Video.component`, whose `init` and `update` it calls directly. A
 * replayed `update` changes the Model from its message alone: one that reads `$.reads` fails it.
 *
 * @category replay
 */
export const prepare = <Frame extends number, Props, Model, Msg>({
  component,
  initialProps,
  events,
}: {
  readonly component: {
    readonly init: (props: Props) => Outcome<Model>
    readonly update: (
      model: Model,
      message: Msg,
      props: Props,
      queries?: undefined,
      shared?: Component.SharedRecord,
    ) => Outcome<Model>
  }
  readonly initialProps: Props
  readonly events: ReadonlyArray<TimedMessage<Frame, Msg>>
}): ((frame: Frame) => Effect.Effect<Model, ReplayError>) => {
  // Stable sort keeps the input order for messages at the same frame.
  const ordered = [...events].sort((a, b) => a.frame - b.frame)
  return Effect.fnUntraced(function* (frame: Frame) {
    let model = yield* check(frame, component.init(initialProps))
    for (const event of ordered) {
      if (event.frame > frame) break
      const before = model
      model = yield* replayed(frame, () => component.update(before, event.message, initialProps, undefined, noReads))
    }
    return model
  })
}
