import * as Cause from "effect/Cause"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import type * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import type * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import { Easing } from "./animation.ts"
import * as Audio from "./audio.ts"
import type * as Captions from "./captions.ts"
import type * as Speech from "./speech/speech.ts"
import {
  type Composition,
  CueSheet,
  FrameIndex,
  type SceneAt,
  type SceneSpan,
  Spec,
  Transition,
  make as makeComposition,
  type NoProps,
} from "./composition.ts"
import * as Decoded from "./internal/decoded.ts"
import * as Assets from "./render/assets.ts"
import * as Scene from "./scene.ts"
import type * as Metrics from "./text/metrics.ts"

export { Transition } from "./composition.ts"

/**
 * What a shot's `prepare` may use: the platform, and the composition's assets.
 *
 * @category models
 */
export type Services = FileSystem.FileSystem | Path.Path | Assets.Assets

type Clip = typeof Audio.Clip.Encoded

/**
 * Where a shot's frame sits in the whole sequence.
 *
 * @category models
 */
export interface ShotFrame {
  /** The same frame counted from the start of the sequence. */
  readonly global: FrameIndex
  readonly scene: SceneSpan
  /** The sequence's format: its size, frame rate and whole duration. */
  readonly video: Spec
  /**
   * The declared fonts' metrics, to measure text with `Video.textWidth(fonts, text, fontSize)`. A view
   * drawn with `VideoUI.shot` reads them instead, `reads: { fonts: Video.Fonts }`.
   */
  readonly fonts: Metrics.Fonts
  /**
   * Every cue of the sequence, in this shot's own frames: the moments scenes declare, and the clips
   * with an `id`, from where they start to where they stop, as said. Empty unless a scene uses cues.
   */
  readonly cues: Audio.Cues
  /** One cue by name, in this shot's own frames. A name no scene or clip gives fails the frame. */
  readonly cue: (name: string) => Audio.Cue
}

/**
 * A cue asked for by a shot that no scene declares and no clip is named.
 *
 * @category errors
 */
export class MissingCue extends Schema.TaggedError<MissingCue>()("MissingCue", {
  cue: Schema.String,
  known: Schema.Array(Schema.String),
}) {
  override get message(): string {
    return `No cue is named "${this.cue}"${this.known.length === 0 ? "" : `: there are ${this.known.join(", ")}`}`
  }
}

/**
 * Renders a shot's frame. `frame` counts from the shot's own start; `at` places it in the sequence.
 *
 * @category models
 */
export type ShotAt<E> = (frame: FrameIndex, at: ShotFrame) => Effect.Effect<Scene.Frame, E>

interface ShotBase {
  readonly name: string
  readonly durationInFrames: number
  readonly clips?: ReadonlyArray<Clip>
  /**
   * Moments of this shot by name, in its own frames: clips anywhere in the sequence can start `at`
   * or `after` them, and every shot reads them in `at.cues`.
   */
  readonly cues?: Readonly<Record<string, number>>
  /** How this shot enters over the end of the previous one. The sequence gets that much shorter. */
  readonly transition?: typeof Transition.Encoded
}

/**
 * A shot renders each frame with `render`, or builds that function once in `prepare`.
 *
 * @category models
 */
export type Shot<E> = ShotBase &
  (
    | { readonly render: ShotAt<E>; readonly prepare?: never }
    | { readonly prepare: (input: unknown) => Effect.Effect<ShotAt<E>, E, Services>; readonly render?: never }
  )

// Why a sequence is invalid, found before any frame renders.

/**
 * A shot's definition doesn't decode: `cause` says why.
 *
 * @category errors
 */
export class InvalidShot extends Schema.TaggedError<InvalidShot>()("InvalidShot", {
  scene: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Invalid scene "${this.scene}": ${this.cause instanceof Error ? this.cause.message : String(this.cause)}`
  }
}

/**
 * Two shots have the same name.
 *
 * @category errors
 */
export class DuplicateScene extends Schema.TaggedError<DuplicateScene>()("DuplicateScene", { scene: Schema.String }) {
  override get message(): string {
    return `Duplicate scene name "${this.scene}"`
  }
}

/**
 * The first shot has a transition, and no shot before it to come from.
 *
 * @category errors
 */
export class NothingToTransitionFrom extends Schema.TaggedError<NothingToTransitionFrom>()("NothingToTransitionFrom", {
  scene: Schema.String,
}) {
  override get message(): string {
    return `The first scene "${this.scene}" has nothing to transition from`
  }
}

/**
 * A transition lasts longer than the shot it enters, or the one it leaves.
 *
 * @category errors
 */
export class TransitionTooLong extends Schema.TaggedError<TransitionTooLong>()("TransitionTooLong", {
  scene: Schema.String,
  previous: Schema.String,
  durationInFrames: Schema.Int,
}) {
  override get message(): string {
    return `The ${this.durationInFrames}-frame transition into "${this.scene}" is longer than "${this.previous}" or "${this.scene}"`
  }
}

/**
 * A shot declares a cue at a frame past its end.
 *
 * @category errors
 */
export class CueOutsideScene extends Schema.TaggedError<CueOutsideScene>()("CueOutsideScene", {
  scene: Schema.String,
  frame: Schema.Int,
}) {
  override get message(): string {
    return `Cue at frame ${this.frame} is outside scene "${this.scene}"`
  }
}

/**
 * Two shots declare a cue of the same name.
 *
 * @category errors
 */
export class DuplicateCue extends Schema.TaggedError<DuplicateCue>()("DuplicateCue", { cue: Schema.String }) {
  override get message(): string {
    return `Two scenes declare the cue "${this.cue}"`
  }
}

/**
 * The sequence's own definition is invalid: a bad shot, a repeated name, a transition or cue that
 * doesn't fit.
 *
 * @category errors
 */
export class SequenceError extends Schema.TaggedError<SequenceError>()("SequenceError", {
  reason: Schema.Union([
    InvalidShot,
    DuplicateScene,
    NothingToTransitionFrom,
    TransitionTooLong,
    CueOutsideScene,
    DuplicateCue,
  ]),
}) {
  override get message(): string {
    return this.reason.message
  }
}

const describe = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/**
 * A shot failed to prepare, or to build a frame. `cause` is the shot's own error, with its type.
 *
 * @category errors
 */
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

const decodeShot = Schema.decodeUnknownExit(
  Schema.Struct({
    name: Schema.NonEmptyString.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/)),
    durationInFrames: Spec.fields.durationInFrames,
    clips: Schema.Array(Audio.Clip),
    cues: Schema.optionalKey(Schema.Record(Schema.NonEmptyString, Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)))),
    transition: Schema.optionalKey(Transition),
  }),
  { onExcessProperty: "error" },
)

interface Planned<E> {
  readonly span: SceneSpan
  readonly transition: Transition | undefined
  readonly shot: Shot<E>
}

interface Plan<E> {
  readonly timeline: ReadonlyArray<SceneSpan>
  readonly clips: ReadonlyArray<Clip>
  /** The scenes' declared cues, in the sequence's frames. */
  readonly cues: Readonly<Record<string, number>>
  readonly shots: ReadonlyArray<Planned<E>>
  readonly duration: number
}

const invalid = (reason: SequenceError["reason"]) => Exit.fail(new SequenceError({ reason }))

// Validates without throwing, so a bad sequence fails inside `prepare` like any other typed error.
const plan = <E>(scenes: ReadonlyArray<Shot<E>>): Exit.Exit<Plan<E>, SequenceError> => {
  const timeline: Array<SceneSpan> = []
  const clips: Array<Clip> = []
  const cues: Record<string, number> = {}
  const shots: Array<Planned<E>> = []
  const names = new Set<string>()
  let duration = 0
  for (const entry of scenes) {
    const { name, durationInFrames, clips: entryClips = [], cues: moments, transition: entrance } = entry
    const decoded = decodeShot({
      name,
      durationInFrames,
      clips: entryClips,
      ...(moments === undefined ? {} : { cues: moments }),
      ...(entrance === undefined ? {} : { transition: entrance }),
    })
    if (Exit.isFailure(decoded)) return invalid(new InvalidShot({ scene: name, cause: Cause.squash(decoded.cause) }))
    const shot = decoded.value
    if (names.has(shot.name)) return invalid(new DuplicateScene({ scene: shot.name }))
    names.add(shot.name)
    const previous = timeline.at(-1)
    const overlap = shot.transition?.durationInFrames ?? 0
    if (shot.transition !== undefined && previous === undefined) {
      return invalid(new NothingToTransitionFrom({ scene: shot.name }))
    }
    if (previous !== undefined && (overlap > previous.durationInFrames || overlap > shot.durationInFrames)) {
      return invalid(new TransitionTooLong({ scene: shot.name, previous: previous.name, durationInFrames: overlap }))
    }
    const audioCues = shot.clips.map(({ startFrame, role, source }) => ({
      localFrame: startFrame ?? FrameIndex.make(0),
      ...(role === undefined ? {} : { role }),
      source:
        source.kind === "file"
          ? String(source.path)
          : source.kind === "speech"
            ? `speech: ${source.text}`
            : "generated WAV",
    }))
    const span: SceneSpan = Object.freeze({
      name: shot.name,
      startFrame: FrameIndex.make(duration - overlap),
      durationInFrames: shot.durationInFrames,
      ...(audioCues.length === 0 ? {} : { audioCues: Object.freeze(audioCues) }),
      ...(shot.transition === undefined ? {} : { transition: shot.transition }),
    })
    for (const clip of shot.clips) {
      const start = clip.startFrame ?? 0
      const remaining = span.durationInFrames - start
      if (remaining <= 0) return invalid(new CueOutsideScene({ scene: span.name, frame: start }))
      clips.push({
        ...clip,
        startFrame: span.startFrame + start,
        durationInFrames: Math.min(remaining, clip.durationInFrames ?? remaining),
      })
    }
    for (const [cue, frame] of Object.entries(shot.cues ?? {})) {
      if (frame >= span.durationInFrames) return invalid(new CueOutsideScene({ scene: span.name, frame }))
      if (cues[cue] !== undefined) return invalid(new DuplicateCue({ cue }))
      cues[cue] = span.startFrame + frame
    }
    timeline.push(span)
    shots.push({ span, transition: shot.transition, shot: entry })
    duration = span.startFrame + span.durationInFrames
  }
  return Exit.succeed({ timeline: Object.freeze(timeline), clips, cues, shots, duration })
}

// The incoming shot draws over the outgoing one as `progress` goes from 0 to 1.
const blend = (
  kind: Transition["kind"],
  progress: number,
  outgoing: Scene.Frame,
  incoming: Scene.Frame,
): Scene.Frame => {
  const { width, height } = outgoing
  const root = (() => {
    switch (kind) {
      case "fade":
        return Scene.group([outgoing.root, { kind: "group", opacity: progress, children: [incoming.root] }])
      case "wipe":
        return Scene.group([
          outgoing.root,
          { kind: "group", clip: { x: 0, y: 0, width: width * progress, height }, children: [incoming.root] },
        ])
      case "slide":
        return Scene.group([
          { kind: "group", translate: { x: -width * progress, y: 0 }, children: [outgoing.root] },
          { kind: "group", translate: { x: width * (1 - progress), y: 0 }, children: [incoming.root] },
        ])
      case "iris": {
        // A circle from the middle, as wide as the frame's diagonal at the end.
        const radius = Math.max(0.01, (Math.hypot(width, height) / 2) * progress)
        const d =
          `M ${width / 2 - radius} ${height / 2} a ${radius} ${radius} 0 1 0 ${2 * radius} 0 ` +
          `a ${radius} ${radius} 0 1 0 ${-2 * radius} 0 Z`
        return Scene.group([outgoing.root, { kind: "group", clip: { d }, children: [incoming.root] }])
      }
      case "slice": {
        // One cut from the bottom-left corner to the top-right, and the halves part across it, far
        // enough at the end to leave the frame.
        const diagonal = Math.hypot(width, height)
        const away = progress * ((width * height) / diagonal) * 1.1
        const across = { x: (-height / diagonal) * away, y: (-width / diagonal) * away }
        const [left, bottom, right, top] = [-width * 0.1, height * 1.1, width * 1.1, -height * 0.1]
        const half = (d: string, sign: 1 | -1): Scene.Node => ({
          kind: "group",
          translate: { x: across.x * sign, y: across.y * sign },
          children: [{ kind: "group", clip: { d }, children: [outgoing.root] }],
        })
        return Scene.group([
          incoming.root,
          half(`M ${left} ${bottom} L ${right} ${top} L ${left} ${top} Z`, 1),
          half(`M ${left} ${bottom} L ${right} ${top} L ${right} ${bottom} Z`, -1),
        ])
      }
      case "zoom":
        return Scene.group([
          outgoing.root,
          {
            kind: "group",
            opacity: progress,
            transform: { scale: 1.12 - 0.12 * progress, origin: { x: width / 2, y: height / 2 } },
            children: [incoming.root],
          },
        ])
    }
  })()
  return Scene.frame({ width, height }, root)
}

/**
 * Shots back to back, or overlapped by their transitions. Each shot renders from its own frame
 * zero and owns its audio cues; captioned cues can be burned in over the whole sequence.
 *
 * @category constructors
 */
export const make = <E, R = never, S = never>({
  format,
  assets,
  scenes,
  audio,
  captions,
}: {
  readonly format: Omit<Spec, "durationInFrames">
  readonly assets: Assets.Options<R, S>
  readonly scenes: readonly [Shot<E>, ...Array<Shot<E>>]
  readonly audio?: Audio.Declaration
  readonly captions?: Captions.Options<E>
}): Composition<
  SequenceError | SceneError<E | MissingCue> | Audio.AudioError | Speech.SpeechError | S,
  R | FileSystem.FileSystem | Path.Path,
  NoProps
> => {
  const planned = plan(scenes)
  const valid = Exit.isSuccess(planned) ? planned.value : undefined
  // Only a sequence whose scenes declare cues or name clips waits for its audio to draw a frame.
  const usesCues =
    valid !== undefined && (Object.keys(valid.cues).length > 0 || valid.clips.some((clip) => clip.id !== undefined))
  const video: Spec = {
    ...format,
    durationInFrames: valid?.duration ?? scenes.reduce((total, shot) => total + shot.durationInFrames, 0),
  }
  const master = Audio.resolve(audio)
  const drawCaption = captions?.draw
  return makeComposition({
    // An invalid plan never reaches a frame: `prepare` fails first.
    video,
    assets,
    scenes: valid?.timeline ?? [],
    ...(valid === undefined || Object.keys(valid.cues).length === 0 ? {} : { cues: valid.cues }),
    ...(valid === undefined || (audio === undefined && valid.clips.length === 0)
      ? {}
      : {
          audio: master.pipe(
            Effect.map((timeline): Audio.TimelineInput => ({
              ...timeline,
              clips: [...(timeline?.clips ?? []), ...valid.clips],
            })),
          ),
        }),
    ...(captions === undefined
      ? {}
      : {
          captions: {
            ...(captions.lingerFrames === undefined ? {} : { lingerFrames: captions.lingerFrames }),
            ...(drawCaption === undefined
              ? {}
              : {
                  draw: (caption: Captions.Active, at: Captions.CaptionFrame) =>
                    drawCaption(caption, at).pipe(
                      Effect.mapError((cause) => new SceneError({ scene: "captions", frame: at.frame, cause })),
                    ),
                }),
          },
        }),
    // A sequence takes no props: its shots get the empty object `--input` decodes to.
    prepare: Effect.fnUntraced(function* (input: NoProps) {
      const { shots } = yield* planned
      const { fonts } = yield* Assets.Assets
      const renderers = yield* Effect.forEach(shots, ({ span, transition, shot }) =>
        (shot.render === undefined ? shot.prepare(input) : Effect.succeed(shot.render)).pipe(
          Effect.map((render) => ({ span, transition, render })),
          Effect.mapError((cause) => new SceneError({ scene: span.name, cause })),
        ),
      )

      // The sequence's cues in a shot's own frames.
      const local = (all: Audio.Cues, span: SceneSpan): Audio.Cues =>
        Object.fromEntries(
          Object.entries(all).map(([name, cue]) => [
            name,
            { start: cue.start - span.startFrame, end: cue.end - span.startFrame },
          ]),
        )

      const renderShot = (shot: (typeof renderers)[number], frame: FrameIndex) =>
        Effect.gen(function* () {
          const sheet = usesCues ? yield* Effect.serviceOption(CueSheet) : Option.none()
          const cues = Option.isSome(sheet) ? local(yield* sheet.value.cues, shot.span) : {}
          const cue = (name: string): Audio.Cue => {
            const found = cues[name]
            // A view takes its cues as props, synchronously: a name that isn't there stops the frame here.
            if (found === undefined) throw new MissingCue({ cue: name, known: Object.keys(cues) })
            return found
          }
          // The shot's own failures, and a cue it asks for that isn't there, are the scene's; a cue sheet
          // that can't be read fails as the audio does.
          return yield* Effect.suspend(() =>
            shot.render(FrameIndex.make(frame - shot.span.startFrame), {
              global: frame,
              scene: shot.span,
              video,
              fonts,
              cues,
              cue,
            }),
          ).pipe(
            Effect.catchDefect((defect) => (Schema.is(MissingCue)(defect) ? Effect.fail(defect) : Effect.die(defect))),
            Effect.mapError((cause) => new SceneError({ scene: shot.span.name, frame, cause })),
          )
        })

      const sceneAt: SceneAt<SequenceError | SceneError<E | MissingCue> | Audio.AudioError | Speech.SpeechError> =
        Effect.fnUntraced(function* (frame: FrameIndex) {
          const active = renderers.filter(
            ({ span }) => frame >= span.startFrame && frame < span.startFrame + span.durationInFrames,
          )
          const [outgoing, incoming] = active
          // The plan covers every frame of the sequence, and the composition rejects frames past its end.
          if (outgoing === undefined) return yield* Effect.die(`No scene covers frame ${frame}`)
          if (incoming === undefined || incoming.transition === undefined) return yield* renderShot(outgoing, frame)
          const [from, to] = yield* Effect.all([renderShot(outgoing, frame), renderShot(incoming, frame)], {
            concurrency: 2,
          })
          const progress = Easing.easeInOut(
            (frame - incoming.span.startFrame + 1) / (incoming.transition.durationInFrames + 1),
          )
          const blended = blend(incoming.transition.kind, progress, from, to)
          // Built only from checked frames and an eased progress in [0, 1].
          return Decoded.has(from) && Decoded.has(to) ? Decoded.mark(blended) : blended
        })
      return sceneAt
    }),
  })
}
