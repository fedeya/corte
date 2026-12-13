import type * as Duration from "effect/Duration"
import type * as Scene from "../scene.ts"

// A nest as a value: what `Film.nest` returns and `Footage.play` places. Here, apart from `Film`, so
// `Footage` reads it without importing the film.

export const NestTypeId = "~corte/Film/Nest"

/**
 * A cut the film edits itself, laid out by `Film.nest`: its name, the size its shots are drawn at,
 * how long it lasts, and what its program returned. `Footage.play` places it, as it does a video.
 *
 * @category models
 */
export interface Nest<A> {
  readonly [NestTypeId]: typeof NestTypeId
  /** What tools and errors call it: `corte timeline` prints it, and an error in it names it. */
  readonly name: string
  readonly size: Scene.Viewport
  /** From its first frame to its last. */
  readonly length: Duration.Duration
  /** What its program returned, such as the moments it marked, in its own time. */
  readonly value: A
}

/**
 * Whether a value is a nest `Film.nest` made.
 *
 * @category guards
 */
export const isNest = (u: unknown): u is Nest<unknown> => typeof u === "object" && u !== null && NestTypeId in u
