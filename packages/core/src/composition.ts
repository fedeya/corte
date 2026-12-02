import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import type * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Audio from "./audio.ts"
import * as Captions from "./captions.ts"
import * as Decoded from "./internal/decoded.ts"
import type { Gpu } from "./internal/gpu.ts"
import * as Assets from "./render/assets.ts"
import * as Scene from "./scene.ts"
import * as Speech from "./speech/speech.ts"

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0))

export const Spec = Schema.Struct({ ...Scene.Viewport.fields, fps: PositiveInt, durationInFrames: PositiveInt })
export type Spec = typeof Spec.Type

export { FrameIndex } from "./internal/frame.ts"
import { FrameIndex } from "./internal/frame.ts"

/**
 * How a scene enters over the end of the one before it: a `fade`, a `wipe` from the left, a `slide`
 * that pushes the last one out, an `iris` that opens from the middle, a `slice` that cuts the last
 * one in two and parts the halves, or a `zoom` that fades in as it settles.
 */
export const Transition = Schema.Struct({
  kind: Schema.Literals(["fade", "wipe", "slide", "iris", "slice", "zoom"]),
  durationInFrames: PositiveInt,
})
export type Transition = typeof Transition.Type

export interface SceneSpan {
  readonly name: string
  readonly startFrame: FrameIndex
  readonly durationInFrames: number
  readonly transition?: Transition
  readonly audioCues?: ReadonlyArray<{
    readonly localFrame: FrameIndex
    readonly role?: typeof Audio.Clip.Type.role
    readonly source: string
  }>
}

export type SceneAt<E> = (frame: FrameIndex) => Effect.Effect<Scene.Frame, E>

/** What a composition's `prepare` may use: the platform, and its assets, loaded once. */
export type Services = FileSystem.FileSystem | Path.Path | Assets.Assets

/**
 * `E` is whatever the composition's own code fails with; it reaches the caller unchanged. `R` is
 * what its sources need beyond the platform, such as `Pixels.Gpu`.
 */
export interface Definition<E, R = never> {
  readonly video: Spec
  /** What it draws with. A source whose own `prepare` fails puts its errors in `E`. */
  readonly assets: Assets.Options<R, E>
  readonly audio?: Audio.Declaration
  /** Burned-in captions from the audio's captioned clips: how long they linger and how they're drawn. */
  readonly captions?: Captions.Options<E>
  readonly scenes?: ReadonlyArray<SceneSpan>
  /** Moments by name, in the composition's frames, that clips can start `at` or `after`. */
  readonly cues?: Readonly<Record<string, number>>
  readonly prepare: (input: unknown) => Effect.Effect<SceneAt<E>, E, Services>
}

const TypeId: unique symbol = Symbol.for("corte/Composition")

export class Composition<out E = unknown, out R = never> {
  readonly [TypeId] = TypeId
  readonly definition: Definition<E, R>

  constructor(definition: Definition<E, R>) {
    this.definition = definition
  }
}

/**
 * A composition: its format, assets and audio, and how it renders each frame. Its error is
 * whatever `prepare` and the frames it returns fail with, each inferred on its own.
 */
export const make = <E = never, P = never, R = never, S = never>(
  definition: Omit<Definition<E, R>, "prepare" | "assets"> & {
    readonly assets: Assets.Options<R, S>
    readonly prepare: (input: unknown) => Effect.Effect<SceneAt<E>, P, Services>
  },
): Composition<E | P | S, R> => new Composition<E | P | S, R>(definition)

/**
 * True for a composition from any copy of corte, which `instanceof` can't promise. A module
 * loaded at run time has no static types, so it's taken to need what corte's own sources may:
 * the platform and the GPU, which corte's command provides.
 */
export const isComposition = (value: unknown): value is Composition<unknown, Gpu> =>
  Predicate.hasProperty(value, TypeId) && value[TypeId] === TypeId

// Why a frame can't be had: each reason says what the frame was and what it should have been.

export class FrameOutOfRangeError extends Schema.TaggedError<FrameOutOfRangeError>(
  "corte/Composition/FrameOutOfRangeError",
)("FrameOutOfRangeError", { frame: Schema.Int, durationInFrames: Schema.Int }) {
  override get message(): string {
    return `Frame ${this.frame} is outside [0, ${this.durationInFrames})`
  }
}

export class FrameSizeError extends Schema.TaggedError<FrameSizeError>("corte/Composition/FrameSizeError")(
  "FrameSizeError",
  { frame: Schema.Int, width: Schema.Int, height: Schema.Int, expected: Scene.Viewport },
) {
  override get message(): string {
    return `Frame ${this.frame} is ${this.width}×${this.height}; expected ${this.expected.width}×${this.expected.height}`
  }
}

export class UnknownSceneError extends Schema.TaggedError<UnknownSceneError>("corte/Composition/UnknownSceneError")(
  "UnknownSceneError",
  { scene: Schema.String, available: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `Unknown scene "${this.scene}". ${
      this.available.length === 0 ? "This composition has no named scenes." : `Available: ${this.available.join(", ")}`
    }`
  }
}

export class OutsideSceneError extends Schema.TaggedError<OutsideSceneError>("corte/Composition/OutsideSceneError")(
  "OutsideSceneError",
  { scene: Schema.String, frame: Schema.Int, durationInFrames: Schema.Int },
) {
  override get message(): string {
    return `Frame ${this.frame} is outside scene "${this.scene}" [0, ${this.durationInFrames})`
  }
}

/** A frame the composition's code returned is not a valid scene frame. */
export class InvalidSceneError extends Schema.TaggedError<InvalidSceneError>("corte/Composition/InvalidSceneError")(
  "InvalidSceneError",
  { frame: Schema.Int, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Frame ${this.frame} is not a valid scene: ${this.cause instanceof Error ? this.cause.message : String(this.cause)}`
  }
}

export class FrameError extends Schema.TaggedError<FrameError>("corte/Composition/FrameError")("FrameError", {
  reason: Schema.Union([FrameOutOfRangeError, FrameSizeError, UnknownSceneError, OutsideSceneError, InvalidSceneError]),
}) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

/**
 * The composition's cues, for its frames to keep time with: every moment declared by name, and every
 * clip with an `id`, from where it starts to where it stops, once the audio is placed and said.
 */
export class CueSheet extends Context.Service<
  CueSheet,
  { readonly cues: Effect.Effect<Audio.Cues, Audio.AudioError | Speech.SpeechError> }
>()("corte/Composition/CueSheet") {}

export interface Prepared<E> {
  readonly video: Spec
  /** The composition's fonts, images and videos, loaded once, for the rasterizer to draw with. */
  readonly assets: Assets.Loaded
  readonly sceneAt: (frame: FrameIndex) => Effect.Effect<Scene.Frame, E | FrameError>
  readonly scenes: ReadonlyArray<SceneSpan>
  /** The audio timeline, built the first time it is asked for, with its speech said. */
  readonly audio: Effect.Effect<Audio.TimelineInput | undefined, Audio.AudioError | Speech.SpeechError>
  /** The subtitles of the audio's captioned clips, timed as they show on screen. */
  readonly captions: Effect.Effect<
    ReadonlyArray<Captions.Cue>,
    Captions.CaptionError | Audio.AudioError | Speech.SpeechError
  >
  /** Every cue by name: the declared moments, and the clips with an `id` as they were placed and said. */
  readonly cues: Effect.Effect<Audio.Cues, Audio.AudioError | Speech.SpeechError>
}

export const findScene = (scenes: ReadonlyArray<SceneSpan>, name: string) => {
  const scene = scenes.find((candidate) => candidate.name === name)
  return scene === undefined
    ? Effect.fail(
        new FrameError({
          reason: new UnknownSceneError({ scene: name, available: scenes.map((scene) => scene.name) }),
        }),
      )
    : Effect.succeed(scene)
}

export const globalFrame = (scene: SceneSpan | undefined, frame: FrameIndex) =>
  scene === undefined
    ? Effect.succeed(frame)
    : frame >= scene.durationInFrames
      ? Effect.fail(
          new FrameError({
            reason: new OutsideSceneError({ scene: scene.name, frame, durationInFrames: scene.durationInFrames }),
          }),
        )
      : Effect.succeed(FrameIndex.make(scene.startFrame + frame))

const decodeSpec = Schema.decodeUnknownEffect(Spec, { onExcessProperty: "error" })

export type PrepareError =
  | Schema.SchemaError
  | Assets.LoadError
  | Captions.CaptionError
  | Audio.AudioError
  | Speech.SpeechError

/**
 * Loads a composition's assets, runs its `prepare` and checks every frame it renders: in range,
 * the declared size, and a valid scene. Burned-in captions draw on top.
 */
export const prepare = Effect.fn("Composition.prepare")(function* <E, R>(
  composition: Composition<E, R>,
  input: unknown,
) {
  const { definition } = composition
  const video = Object.freeze({ ...(yield* decodeSpec(definition.video)) })
  const assets = yield* Assets.load(definition.assets, video)
  const render = yield* definition.prepare(input).pipe(Effect.provideService(Assets.Assets, assets))

  const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
  // Lines said by Speech.say need a synthesizer; a composition without them needs none.
  const synthesizer = yield* Effect.serviceOption(Speech.Synthesizer)
  const audio = yield* Effect.cached(
    Audio.resolve(definition.audio).pipe(
      Effect.flatMap((timeline) => (timeline === undefined ? Effect.undefined : Speech.resolve(timeline, synthesizer))),
      // Once every line has its length, the ones said one after another find their frames.
      Effect.flatMap((timeline) =>
        timeline === undefined ? Effect.undefined : Audio.place(timeline, video.fps, definition.cues),
      ),
      Effect.provideContext(platform),
    ),
  )
  const cueSheet = yield* Effect.cached(
    audio.pipe(
      Effect.flatMap((timeline) => Audio.cues(timeline, video.fps, definition.cues)),
      Effect.provideContext(platform),
    ),
  )
  const captions = yield* Effect.cached(
    audio.pipe(
      Effect.flatMap((timeline) =>
        timeline === undefined || !timeline.clips.some((clip) => clip.caption !== undefined)
          ? Effect.succeed([])
          : Captions.cues({
              clips: timeline.clips,
              fps: video.fps,
              totalFrames: video.durationInFrames,
              ...(definition.captions?.lingerFrames === undefined
                ? {}
                : { lingerFrames: definition.captions.lingerFrames }),
            }),
      ),
      Effect.provideContext(platform),
    ),
  )
  const draw = definition.captions?.draw
  const cues = draw === undefined ? [] : yield* captions
  // Captions come from the audio, so drawing them waits for it anyway: they keep time with its cues too.
  const sheet = draw === undefined ? {} : yield* cueSheet

  const checked = Effect.fnUntraced(function* (frame: FrameIndex, scene: Scene.Frame) {
    if (scene.width !== video.width || scene.height !== video.height) {
      return yield* new FrameError({
        reason: new FrameSizeError({ frame, width: scene.width, height: scene.height, expected: video }),
      })
    }
    // Views come decoded from VideoUI; frames built by hand are checked, and clamped, here.
    return Decoded.has(scene)
      ? scene
      : yield* Scene.decode(scene).pipe(
          Effect.mapError((cause) => new FrameError({ reason: new InvalidSceneError({ frame, cause }) })),
        )
  })

  const sceneAt = Effect.fnUntraced(function* (frame: FrameIndex) {
    if (frame >= video.durationInFrames) {
      return yield* new FrameError({
        reason: new FrameOutOfRangeError({ frame, durationInFrames: video.durationInFrames }),
      })
    }
    // A frame that keeps time with its cues asks for them; the others never wait for the audio.
    const picture = yield* checked(
      frame,
      yield* render(frame).pipe(Effect.provideService(CueSheet, { cues: cueSheet })),
    )
    const caption = draw === undefined ? undefined : Captions.at(cues, frame)
    if (draw === undefined || caption === undefined) return picture
    const overlay = yield* checked(frame, yield* draw(caption, { frame, video, fonts: assets.fonts, cues: sheet }))
    return Decoded.mark(Scene.frame(video, Scene.group([picture.root, overlay.root])))
  })

  const { scenes = [] } = definition
  const prepared: Prepared<E> = { video, assets, sceneAt, scenes, audio, captions, cues: cueSheet }
  return prepared
})

export type PrepareRequirements = Assets.LoadRequirements | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
