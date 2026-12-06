import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Pixels from "../pixels.ts"

// Sources drawn on other threads. A `Pixels.source` given `draw` is pure, so a thread that loads
// the same film has it too, by its name: each one is listed here as it's made, and another thread
// that imports the film's module lists the same ones, made by the same code. A name made once is
// the same source on every thread; one made twice, or only after the module loaded, isn't, and
// is drawn where it's prepared.

/** A source as a thread finds it: what draws into a canvas from params as a frame holds them. */
export interface Listed {
  readonly draw: (
    canvas: Pixels.Canvas,
    params: unknown,
    inputs: Pixels.Inputs,
  ) => Effect.Effect<void, Pixels.SourceError>
}

const listed = new Map<string, Array<Listed>>()

/** Lists a source under its name, as its module makes it. */
export const list = (name: string, source: Listed): Listed => {
  const named = listed.get(name)
  if (named === undefined) listed.set(name, [source])
  else named.push(source)
  return source
}

/** The source made under `name`, when it was the only one: another thread made the same. */
export const find = (name: string): Listed | undefined => {
  const named = listed.get(name)
  return named?.length === 1 ? named[0] : undefined
}

/**
 * Threads that draw sources: `fill` draws on one of them and answers whether it did. It doesn't
 * when that thread has no source by the name, and the source is drawn here instead. A source goes
 * to them once it took `worth` or longer on each of a few draws in a row here: one that draws
 * faster draws here, where its pixels needn't travel.
 */
export interface Threads {
  readonly worth: Duration.Duration
  readonly fill: (
    source: string,
    canvas: Pixels.Canvas,
    params: unknown,
    inputs: Pixels.Inputs,
  ) => Effect.Effect<boolean, Pixels.SourceError>
}

/** The threads a render draws sources on, when it has them: none draws each source where it's prepared. */
export const Threads = Context.Reference<Threads | undefined>("corte/internal/Threads", {
  defaultValue: () => undefined,
})

/**
 * Whether sources draw here whatever their place: measuring a frame alone, its sources' own work,
 * without their pixels travelling and without moving them or counting their draws.
 */
export const Here = Context.Reference<boolean>("corte/internal/SourceThreads/Here", { defaultValue: () => false })

// How many slow draws in a row here make a source worth a thread: one can be slow only because it
// ran before the code was compiled, or the garbage collector ran in the middle of it.
const inARow = 3
// A draw this long is the source's own work, not a pause: it goes to threads at once, rather than
// hold every frame in flight on this thread for two more.
const atOnce = Duration.millis(100)

/**
 * A source drawn here until it has drawn slowly a few times in a row, or once very slowly, then on
 * `threads`: one that is quick at first, while it's small, goes there once it grows. Where it draws changes nothing in
 * what it draws.
 */
export const spread = (threads: Threads, name: string, here: Pixels.Drawer): Pixels.Drawer => {
  let slow = 0
  // A thread that has no source by its name never will: the source stays here.
  let place: "here" | "there" | "only here" = "here"
  const drawHere = (canvas: Pixels.Canvas, params: unknown, inputs: Pixels.Inputs) =>
    place === "here"
      ? Effect.timed(here.fill(canvas, params, inputs)).pipe(
          Effect.tap(([took]) =>
            Effect.sync(() => {
              slow = Duration.isLessThan(took, threads.worth) ? 0 : slow + 1
              const worth = slow >= inARow || Duration.isGreaterThanOrEqualTo(took, atOnce)
              if (worth && place === "here") place = "there"
            }),
          ),
          Effect.asVoid,
        )
      : here.fill(canvas, params, inputs)
  const drawn = (canvas: Pixels.Canvas, params: unknown, inputs: Pixels.Inputs) =>
    place === "there"
      ? threads.fill(name, canvas, params, inputs).pipe(
          Effect.flatMap((drawn) => {
            if (drawn) return Effect.void
            place = "only here"
            return drawHere(canvas, params, inputs)
          }),
        )
      : drawHere(canvas, params, inputs)
  return {
    fill: (canvas, params, inputs = new Map()) =>
      Effect.gen(function* () {
        return (yield* Here) ? yield* here.fill(canvas, params, inputs) : yield* drawn(canvas, params, inputs)
      }),
  }
}
