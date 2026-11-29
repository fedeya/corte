import { Cause, Data, Effect, Exit, Schema } from "effect"
import { Easing } from "./animation.ts"
import * as Audio from "./audio.ts"
import type * as Captions from "./captions.ts"
import {
  Composition, type Definition, FrameIndex, type SceneAt, type SceneSpan, type Services, Spec, Transition,
} from "./composition.ts"
import * as Decoded from "./internal/decoded.ts"
import * as Assets from "./render/assets.ts"
import * as Scene from "./scene.ts"
import type * as Metrics from "./text/metrics.ts"

export { Transition } from "./composition.ts"

type Clip = typeof Audio.Clip.Encoded

/** Where a shot's frame sits in the whole sequence. */
export interface ShotFrame {
  /** The same frame counted from the start of the sequence. */
  readonly global: FrameIndex
  readonly scene: SceneSpan
  /** The sequence's format: its size, frame rate and whole duration. */
  readonly video: Spec
  /**
   * The declared fonts' metrics, as data a component can take as a prop (`Video.Fonts`) to measure
   * text in its view with `Video.textWidth(fonts, text, fontSize)`.
   */
  readonly fonts: Metrics.Fonts
}

/** Renders a shot's frame. `frame` counts from the shot's own start; `at` places it in the sequence. */
export type ShotAt<E> = (frame: FrameIndex, at: ShotFrame) => Effect.Effect<Scene.Frame, E>

interface ShotBase {
  readonly name: string
  readonly durationInFrames: number
  readonly clips?: ReadonlyArray<Clip>
  /** How this shot enters over the end of the previous one. The sequence gets that much shorter. */
  readonly transition?: typeof Transition.Encoded
}

/** A shot renders each frame with `render`, or builds that function once in `prepare`. */
export type Shot<E> = ShotBase & (
  | { readonly render: ShotAt<E>; readonly prepare?: never }
  | { readonly prepare: (input: unknown) => Effect.Effect<ShotAt<E>, E, Services>; readonly render?: never }
)

// Why a sequence is invalid, found before any frame renders.

export class InvalidShot extends Schema.TaggedError<InvalidShot>()("InvalidShot", {
  scene: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Invalid scene "${this.scene}": ${this.cause instanceof Error ? this.cause.message : String(this.cause)}`
  }
}

export class DuplicateScene extends Schema.TaggedError<DuplicateScene>()("DuplicateScene", { scene: Schema.String }) {
  override get message(): string {
    return `Duplicate scene name "${this.scene}"`
  }
}

export class NothingToTransitionFrom extends Schema.TaggedError<NothingToTransitionFrom>()("NothingToTransitionFrom", {
  scene: Schema.String,
}) {
  override get message(): string {
    return `The first scene "${this.scene}" has nothing to transition from`
  }
}

export class TransitionTooLong extends Schema.TaggedError<TransitionTooLong>()("TransitionTooLong", {
  scene: Schema.String,
  previous: Schema.String,
  durationInFrames: Schema.Int,
}) {
  override get message(): string {
    return `The ${this.durationInFrames}-frame transition into "${this.scene}" is longer than "${this.previous}" or "${this.scene}"`
  }
}

export class CueOutsideScene extends Schema.TaggedError<CueOutsideScene>()("CueOutsideScene", {
  scene: Schema.String,
  frame: Schema.Int,
}) {
  override get message(): string {
    return `Audio cue at frame ${this.frame} is outside scene "${this.scene}"`
  }
}

/** The sequence's own definition is invalid: a bad shot, a repeated name, a transition or cue that doesn't fit. */
export class SequenceError extends Schema.TaggedError<SequenceError>()("SequenceError", {
  reason: Schema.Union([InvalidShot, DuplicateScene, NothingToTransitionFrom, TransitionTooLong, CueOutsideScene]),
}) {
  override get message(): string {
    return this.reason.message
  }
}

const describe = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)

/** A shot failed to prepare, or to build a frame. `cause` is the shot's own error, with its type. */
export class SceneError<out E> extends Data.TaggedError("SceneError")<{
  readonly scene: string
  /** The sequence's frame, when building it failed; absent when the shot failed to prepare. */
  readonly frame?: FrameIndex
  readonly cause: E
}> {
  override get message(): string {
    return this.frame === undefined
      ? `Cannot prepare scene "${this.scene}": ${describe(this.cause)}`
      : `Scene "${this.scene}" at frame ${this.frame}: ${describe(this.cause)}`
  }
}

const decodeShot = Schema.decodeUnknownExit(Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/)),
  durationInFrames: Spec.fields.durationInFrames,
  clips: Schema.Array(Audio.Clip),
  transition: Schema.optionalKey(Transition),
}), { onExcessProperty: "error" })

interface Planned<E> {
  readonly span: SceneSpan
  readonly transition: Transition | undefined
  readonly shot: Shot<E>
}

interface Plan<E> {
  readonly timeline: ReadonlyArray<SceneSpan>
  readonly clips: ReadonlyArray<Clip>
  readonly shots: ReadonlyArray<Planned<E>>
  readonly duration: number
}

const invalid = (reason: SequenceError["reason"]) => Exit.fail(new SequenceError({ reason }))

// Validates without throwing, so a bad sequence fails inside `prepare` like any other typed error.
const plan = <E>(scenes: ReadonlyArray<Shot<E>>): Exit.Exit<Plan<E>, SequenceError> => {
  const timeline: Array<SceneSpan> = []
  const clips: Array<Clip> = []
  const shots: Array<Planned<E>> = []
  const names = new Set<string>()
  let duration = 0
  for (const entry of scenes) {
    const { name, durationInFrames, clips: cues = [], transition: entrance } = entry
    const decoded = decodeShot({ name, durationInFrames, clips: cues, ...(entrance === undefined ? {} : { transition: entrance }) })
    if (Exit.isFailure(decoded)) return invalid(new InvalidShot({ scene: name, cause: Cause.squash(decoded.cause) }))
    const shot = decoded.value
    if (names.has(shot.name)) return invalid(new DuplicateScene({ scene: shot.name }))
    names.add(shot.name)
    const previous = timeline.at(-1)
    const overlap = shot.transition?.durationInFrames ?? 0
    if (shot.transition !== undefined && previous === undefined) return invalid(new NothingToTransitionFrom({ scene: shot.name }))
    if (previous !== undefined && (overlap > previous.durationInFrames || overlap > shot.durationInFrames)) {
      return invalid(new TransitionTooLong({ scene: shot.name, previous: previous.name, durationInFrames: overlap }))
    }
    const audioCues = shot.clips.map(({ startFrame, role, source }) => ({
      localFrame: startFrame ?? FrameIndex.make(0),
      ...(role === undefined ? {} : { role }),
      source: source.kind === "file" ? String(source.path) : source.kind === "speech" ? `speech: ${source.text}` : "generated WAV",
    }))
    const span: SceneSpan = Object.freeze({
      name: shot.name, startFrame: FrameIndex.make(duration - overlap), durationInFrames: shot.durationInFrames,
      ...(audioCues.length === 0 ? {} : { audioCues: Object.freeze(audioCues) }),
      ...(shot.transition === undefined ? {} : { transition: shot.transition }),
    })
    for (const clip of shot.clips) {
      const start = clip.startFrame ?? 0
      const remaining = span.durationInFrames - start
      if (remaining <= 0) return invalid(new CueOutsideScene({ scene: span.name, frame: start }))
      clips.push({ ...clip, startFrame: span.startFrame + start, durationInFrames: Math.min(remaining, clip.durationInFrames ?? remaining) })
    }
    timeline.push(span)
    shots.push({ span, transition: shot.transition, shot: entry })
    duration = span.startFrame + span.durationInFrames
  }
  return Exit.succeed({ timeline: Object.freeze(timeline), clips, shots, duration })
}

// The incoming shot draws over the outgoing one as `progress` goes from 0 to 1.
const blend = (kind: Transition["kind"], progress: number, outgoing: Scene.Frame, incoming: Scene.Frame): Scene.Frame => {
  const { width, height } = outgoing
  const root = (() => {
    switch (kind) {
      case "fade":
        return Scene.group([outgoing.root, { kind: "group", opacity: progress, children: [incoming.root] }])
      case "wipe":
        return Scene.group([outgoing.root, { kind: "group", clip: { x: 0, y: 0, width: width * progress, height }, children: [incoming.root] }])
      case "slide":
        return Scene.group([
          { kind: "group", translate: { x: -width * progress, y: 0 }, children: [outgoing.root] },
          { kind: "group", translate: { x: width * (1 - progress), y: 0 }, children: [incoming.root] },
        ])
      case "iris": {
        // A circle from the middle, as wide as the frame's diagonal at the end.
        const radius = Math.max(0.01, Math.hypot(width, height) / 2 * progress)
        const d = `M ${width / 2 - radius} ${height / 2} a ${radius} ${radius} 0 1 0 ${2 * radius} 0 ` +
          `a ${radius} ${radius} 0 1 0 ${-2 * radius} 0 Z`
        return Scene.group([outgoing.root, { kind: "group", clip: { d }, children: [incoming.root] }])
      }
      case "slice": {
        // One cut from the bottom-left corner to the top-right, and the halves part across it, far
        // enough at the end to leave the frame.
        const diagonal = Math.hypot(width, height)
        const away = progress * (width * height / diagonal) * 1.1
        const across = { x: (-height / diagonal) * away, y: (-width / diagonal) * away }
        const [left, bottom, right, top] = [-width * 0.1, height * 1.1, width * 1.1, -height * 0.1]
        const half = (d: string, sign: 1 | -1): Scene.Node => ({
          kind: "group", translate: { x: across.x * sign, y: across.y * sign },
          children: [{ kind: "group", clip: { d }, children: [outgoing.root] }],
        })
        return Scene.group([
          incoming.root,
          half(`M ${left} ${bottom} L ${right} ${top} L ${left} ${top} Z`, 1),
          half(`M ${left} ${bottom} L ${right} ${top} L ${right} ${bottom} Z`, -1),
        ])
      }
      case "zoom":
        return Scene.group([outgoing.root, {
          kind: "group", opacity: progress,
          transform: { scale: 1.12 - 0.12 * progress, origin: { x: width / 2, y: height / 2 } },
          children: [incoming.root],
        }])
    }
  })()
  return Scene.frame({ width, height }, root)
}

/**
 * Shots back to back, or overlapped by their transitions. Each shot renders from its own frame
 * zero and owns its audio cues; captioned cues can be burned in over the whole sequence.
 */
export const make = <E>({
  format, assets, scenes, audio, captions,
}: {
  readonly format: Omit<Spec, "durationInFrames">
  readonly assets: Definition<E>["assets"]
  readonly scenes: readonly [Shot<E>, ...Array<Shot<E>>]
  readonly audio?: Audio.Declaration
  readonly captions?: Captions.Options<E>
}): Composition<SequenceError | SceneError<E>> => {
  const planned = plan(scenes)
  const valid = Exit.isSuccess(planned) ? planned.value : undefined
  const video: Spec = { ...format, durationInFrames: valid?.duration ?? scenes.reduce((total, shot) => total + shot.durationInFrames, 0) }
  const master = Audio.resolve(audio)
  const drawCaption = captions?.draw
  return new Composition<SequenceError | SceneError<E>>({
    // An invalid plan never reaches a frame: `prepare` fails first.
    video,
    assets,
    scenes: valid?.timeline ?? [],
    ...(valid === undefined || (audio === undefined && valid.clips.length === 0) ? {} : {
      audio: master.pipe(Effect.map((timeline): Audio.TimelineInput => ({
        ...timeline,
        clips: [...timeline?.clips ?? [], ...valid.clips],
      }))),
    }),
    ...(captions === undefined ? {} : {
      captions: {
        ...captions.lingerFrames === undefined ? {} : { lingerFrames: captions.lingerFrames },
        ...drawCaption === undefined ? {} : {
          draw: (caption: Captions.Active, at: Captions.CaptionFrame) => drawCaption(caption, at).pipe(
            Effect.mapError((cause) => new SceneError({ scene: "captions", frame: at.frame, cause }))),
        },
      },
    }),
    prepare: Effect.fnUntraced(function* (input) {
      const { shots } = yield* planned
      const { fonts } = yield* Assets.Assets
      const renderers = yield* Effect.forEach(shots, ({ span, transition, shot }) =>
        (shot.render === undefined ? shot.prepare(input) : Effect.succeed(shot.render)).pipe(
          Effect.map((render) => ({ span, transition, render })),
          Effect.mapError((cause) => new SceneError({ scene: span.name, cause })),
        ))

      const renderShot = (shot: typeof renderers[number], frame: FrameIndex) =>
        shot.render(FrameIndex.make(frame - shot.span.startFrame), { global: frame, scene: shot.span, video, fonts }).pipe(
          Effect.mapError((cause) => new SceneError({ scene: shot.span.name, frame, cause })),
        )

      const sceneAt: SceneAt<SequenceError | SceneError<E>> = Effect.fnUntraced(function* (frame: FrameIndex) {
        const active = renderers.filter(({ span }) => frame >= span.startFrame && frame < span.startFrame + span.durationInFrames)
        const [outgoing, incoming] = active
        // The plan covers every frame of the sequence, and the composition rejects frames past its end.
        if (outgoing === undefined) return yield* Effect.die(`No scene covers frame ${frame}`)
        if (incoming === undefined || incoming.transition === undefined) return yield* renderShot(outgoing, frame)
        const [from, to] = yield* Effect.all([renderShot(outgoing, frame), renderShot(incoming, frame)], { concurrency: 2 })
        const progress = Easing.easeInOut((frame - incoming.span.startFrame + 1) / (incoming.transition.durationInFrames + 1))
        const blended = blend(incoming.transition.kind, progress, from, to)
        // Built only from checked frames and an eased progress in [0, 1].
        return Decoded.has(from) && Decoded.has(to) ? Decoded.mark(blended) : blended
      })
      return sceneAt
    }),
  })
}
