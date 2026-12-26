import * as Schema from "effect/Schema"
import * as Assets from "../assets/assets.ts"
import { FrameLayoutError } from "../layout/diagnostics.ts"
import * as Pixels from "../pixels.ts"

// Why a component tree didn't become a scene frame.

/**
 * A component's `init`, `update` or `view` threw or failed. `cause` is what it threw.
 *
 * @category errors
 */
export class ComponentFailedError extends Schema.TaggedError<ComponentFailedError>(
  "corte/VideoUI/ComponentFailedError",
)("ComponentFailedError", {
  component: Schema.String,
  path: Schema.String,
  /** Where it failed: `init`, `update`, `view`, … */
  phase: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    const cause = this.cause instanceof Error ? this.cause.message : String(this.cause)
    return `${this.component} (${this.path}) failed in ${this.phase}: ${cause}`
  }
}

/**
 * Instances that waited on something a frame can't wait for, such as a Layer or a Model that can't
 * be encoded.
 *
 * @category errors
 */
export class ComponentDeferredError extends Schema.TaggedError<ComponentDeferredError>(
  "corte/VideoUI/ComponentDeferredError",
)("ComponentDeferredError", { paths: Schema.Array(Schema.String) }) {
  override get message(): string {
    return `Components did not settle in the frame: ${this.paths.join(", ")}`
  }
}

/**
 * A component issued a Command. Frames are pure functions of their props: a Command would run
 * in a live preview and not in the export, so neither accepts one.
 *
 * @category errors
 */
export class CommandIssuedError extends Schema.TaggedError<CommandIssuedError>("corte/VideoUI/CommandIssuedError")(
  "CommandIssuedError",
  { path: Schema.String, command: Schema.String },
) {
  override get message(): string {
    return `${this.path} issued the Command ${this.command}; a video frame can't run Commands, so compute it from props`
  }
}

/**
 * The view drew something the scene IR has no element for, put it in the wrong place, or drew a
 * value the scene doesn't take, such as a path with a `NaN` in it. `view` names the view that drew
 * it, by its `Video.view` name, when it's known.
 *
 * @category errors
 */
export class InvalidTreeError extends Schema.TaggedError<InvalidTreeError>("corte/VideoUI/InvalidTreeError")(
  "InvalidTreeError",
  { problem: Schema.String, view: Schema.optionalKey(Schema.String) },
) {
  override get message(): string {
    return this.problem
  }
}

/**
 * The live preview closed, or a capture didn't commit a frame.
 *
 * @category errors
 */
export class PreviewUnavailableError extends Schema.TaggedError<PreviewUnavailableError>(
  "corte/VideoUI/PreviewUnavailableError",
)("PreviewUnavailableError", { component: Schema.String, closed: Schema.Boolean }) {
  override get message(): string {
    return this.closed ? "The video preview has closed" : `${this.component} did not commit a preview frame`
  }
}

/**
 * A value `VideoUI.prerender`'s `shared` gives isn't one its key takes, such as a moment at 0 fps or
 * a cut at 29.97: each is decoded with its key's own Schema before anything is drawn. `key` is the key
 * as a view reads it, `Video.Time` or `Cut.Cut`, and `cause` the Schema's error.
 *
 * @category errors
 */
export class InvalidSharedValueError extends Schema.TaggedError<InvalidSharedValueError>(
  "corte/VideoUI/InvalidSharedValueError",
)("InvalidSharedValueError", { key: Schema.String, cause: Schema.Defect() }) {
  override get message(): string {
    const cause = this.cause instanceof Error ? this.cause.message : String(this.cause)
    return `The value given for ${this.key} isn't one it takes: ${cause}`
  }
}

/**
 * A component couldn't be drawn to the scene IR: it failed, waited on something, issued a Command,
 * drew something the scene has no element for, needed a point layout couldn't resolve, or was given
 * a value its key doesn't take. `reason` says which.
 *
 * Its reason names the view. A view that threw is a `ComponentFailedError`; one that drew a `NaN`,
 * often from dividing by a length that can be 0, an `InvalidTreeError`; two files under one name
 * an `Assets.UndeclaredAssetError`, naming both; a file that fails to open on the first frame that
 * draws it, an `Assets.AssetError`; and a pixel source or 3D world that fails, a
 * `Pixels.SourceError`.
 *
 * @category errors
 */
export class SceneTreeError extends Schema.TaggedError<SceneTreeError>("corte/VideoUI/SceneTreeError")(
  "SceneTreeError",
  {
    reason: Schema.Union([
      ComponentFailedError,
      ComponentDeferredError,
      CommandIssuedError,
      InvalidTreeError,
      FrameLayoutError,
      PreviewUnavailableError,
      InvalidSharedValueError,
      Pixels.SourceError,
      Assets.AssetError,
      Assets.UndeclaredAssetError,
    ]),
  },
) {
  override readonly cause = this.reason

  override get message(): string {
    return this.reason.message
  }
}

export const treeError = (problem: string, view?: string) =>
  new SceneTreeError({ reason: new InvalidTreeError(view === undefined ? { problem } : { problem, view }) })

// A value as an error shows it: text quoted and cut short, a number as it is.
export const shown = (value: unknown) => {
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (typeof value !== "string") return undefined
  return JSON.stringify(value.length > 60 ? `${value.slice(0, 57)}…` : value)
}
