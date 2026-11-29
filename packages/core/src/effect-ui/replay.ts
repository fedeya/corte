import { Effect, Schema } from "effect"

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
 * A replayed `init` or `update` issued a Command, an event or a send. A frame is the Model after
 * its messages and nothing else: the export would drop those, so the replay refuses them.
 */
export class ReplayError extends Schema.TaggedError<ReplayError>()("ReplayError", {
  frame: Schema.Int,
  issued: Schema.Literals(["Commands", "events", "sends"]),
}) {
  override get message(): string {
    return `Replaying frame ${this.frame} issued ${this.issued}; recorded edits may only change the Model`
  }
}

const check = <Model>(frame: number, outcome: Outcome<Model>) =>
  (outcome.commands?.length ?? 0) > 0 ? Effect.fail(new ReplayError({ frame, issued: "Commands" }))
  : (outcome.emitted?.length ?? 0) > 0 ? Effect.fail(new ReplayError({ frame, issued: "events" }))
  : (outcome.sends?.length ?? 0) > 0 ? Effect.fail(new ReplayError({ frame, issued: "sends" }))
  : Effect.succeed(outcome.model)

/**
 * The Model at any frame: `init`, then every recorded message up to that frame, each after a
 * seek to its own frame, then a seek to the frame itself. Pass a component made with
 * `Video.component`, whose `init` and `update` it calls directly.
 */
export const prepare = <Frame extends number, Props, Model, Msg>({
  component, initialProps, events, seek,
}: {
  readonly component: {
    readonly init: (props: Props) => Outcome<Model>
    readonly update: (model: Model, message: Msg, props: Props) => Outcome<Model>
  }
  readonly initialProps: Props
  readonly events: ReadonlyArray<TimedMessage<Frame, Msg>>
  readonly seek: (frame: Frame) => Msg
}): ((frame: Frame) => Effect.Effect<Model, ReplayError>) => {
  // Stable sort keeps the input order for messages at the same frame.
  const ordered = [...events].sort((a, b) => a.frame - b.frame)
  return Effect.fnUntraced(function* (frame: Frame) {
    let model = yield* check(frame, component.init(initialProps))
    for (const event of ordered) {
      if (event.frame > frame) break
      model = yield* check(frame, component.update(model, seek(event.frame), initialProps))
      model = yield* check(frame, component.update(model, event.message, initialProps))
    }
    return yield* check(frame, component.update(model, seek(frame), initialProps))
  })
}
