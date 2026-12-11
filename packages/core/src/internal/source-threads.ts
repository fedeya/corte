import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Pixels from "../pixels.ts"

// Sources drawn on other threads, and filters, which draw as sources do. A `Pixels.source` or a
// `Pixels.filter` drawn by a function of the film's own, given `draw` or returned by `prepare`, is
// pure, so a thread that loads the same film draws it the same: the thread prepares it from the
// composition's assets, by its name, as the render's own thread did. Sources corte draws in Skia or
// on the GPU, shaders and 3D, aren't drawn by such a function and stay where they're prepared.

/** What a thread draws: a source, with the frame's inputs, or a filter, over a layer placed in it. */
export type Job =
  | { readonly kind: "source"; readonly inputs: Pixels.Inputs }
  | { readonly kind: "filter"; readonly layer: Pixels.Canvas; readonly placement: Pixels.Placement }

/** How a source or a filter fills a canvas from params as a frame holds them. */
export type Fill<J extends Job> = (
  canvas: Pixels.Canvas,
  params: unknown,
  job: J,
) => Effect.Effect<void, Pixels.SourceError>

// The drawers a function of the film's own draws: only these can draw on another thread.
const movable = new WeakSet<Pixels.Drawer | Pixels.FilterDrawer>()

/** Marks a drawer as drawn by a function of the film's own, which a thread can draw as well. */
export const drawnByFunction = <D extends Pixels.Drawer | Pixels.FilterDrawer>(drawer: D): D => {
  movable.add(drawer)
  return drawer
}

/** Whether a prepared drawer can draw on a render's threads. */
export const isMovable = (drawer: Pixels.Drawer | Pixels.FilterDrawer): boolean => movable.has(drawer)

/**
 * Threads that draw sources: `fill` draws on one of them and answers whether it did. It doesn't
 * when a thread can't prepare the source, and says why to whoever reports the render; the source
 * is drawn here instead. A source goes to them once it took `worth` or longer on each of a few
 * draws in a row here: one that draws faster draws here, where its pixels needn't travel.
 */
export interface Threads {
  readonly worth: Duration.Duration
  readonly fill: (
    source: string,
    canvas: Pixels.Canvas,
    params: unknown,
    job: Job,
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
 * `threads`: one that is quick at first, while it's small, goes there once it grows. Where it draws
 * changes nothing in what it draws.
 */
const spread = <J extends Job>(threads: Threads, name: string, here: Fill<J>): Fill<J> => {
  let slow = 0
  // A thread that can't draw it never will: the source stays here.
  let place: "here" | "there" | "only here" = "here"
  const drawHere: Fill<J> = (canvas, params, job) =>
    place === "here"
      ? Effect.timed(here(canvas, params, job)).pipe(
          Effect.tap(([took]) =>
            Effect.sync(() => {
              slow = Duration.isLessThan(took, threads.worth) ? 0 : slow + 1
              const worth = slow >= inARow || Duration.isGreaterThanOrEqualTo(took, atOnce)
              if (worth && place === "here") place = "there"
            }),
          ),
          Effect.asVoid,
        )
      : here(canvas, params, job)
  const drawn: Fill<J> = (canvas, params, job) =>
    place === "there"
      ? threads.fill(name, canvas, params, job).pipe(
          Effect.flatMap((drawn) => {
            if (drawn) return Effect.void
            place = "only here"
            return drawHere(canvas, params, job)
          }),
        )
      : drawHere(canvas, params, job)
  return (canvas, params, job) =>
    Effect.gen(function* () {
      return (yield* Here) ? yield* here(canvas, params, job) : yield* drawn(canvas, params, job)
    })
}

/** A prepared source that moves to `threads` once it's slow, when a function of the film's own draws it. */
export const spreadSource = (threads: Threads, name: string, drawer: Pixels.Drawer): Pixels.Drawer => {
  if (!movable.has(drawer)) return drawer
  const fill = spread<Extract<Job, { kind: "source" }>>(threads, name, (canvas, params, { inputs }) =>
    drawer.fill(canvas, params, inputs),
  )
  return { fill: (canvas, params, inputs = new Map()) => fill(canvas, params, { kind: "source", inputs }) }
}

/** A prepared filter that moves to `threads` once it's slow, when a function of the film's own draws it. */
export const spreadFilter = (threads: Threads, name: string, drawer: Pixels.FilterDrawer): Pixels.FilterDrawer => {
  if (!movable.has(drawer)) return drawer
  const fill = spread<Extract<Job, { kind: "filter" }>>(threads, name, (canvas, params, { layer, placement }) =>
    drawer.fill(canvas, params, layer, placement),
  )
  return {
    fill: (canvas, params, layer, placement) => fill(canvas, params, { kind: "filter", layer, placement }),
    reach: drawer.reach,
  }
}
