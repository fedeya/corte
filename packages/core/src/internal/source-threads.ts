import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Pixels from "../pixels.ts"

// Sources drawn on other threads, and filters, which draw as sources do. A `Pixels.source` or a
// `Pixels.filter` loads what it needs once, on the render's own thread, as data its Schema
// describes, and draws with a pure function of its params, that data and its inputs: a thread
// that loads the same film finds the source among the composition's declared ones, is sent the
// data once, and draws it the same. Sources corte draws in Skia or on the GPU, shaders and 3D,
// aren't drawn by such a function and stay where they're prepared.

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

/**
 * A declared source or filter as a thread draws it: `bind` decodes the data its `load` made, sent to
 * the thread encoded, and gives what fills a canvas from params as a frame holds them. `loads` says
 * whether it needs data at all.
 */
export type Form =
  | {
      readonly kind: "source"
      readonly loads: boolean
      readonly bind: (sent: Sent | undefined) => Effect.Effect<Pixels.Drawer["fill"], string>
    }
  | {
      readonly kind: "filter"
      readonly loads: boolean
      readonly bind: (sent: Sent | undefined) => Effect.Effect<Pixels.FilterDrawer["fill"], string>
    }

// The sources and filters a film draws with a function of its own, by value: a thread finds the
// one a composition declares here.
const forms = new WeakMap<Pixels.Any, Form>()

/** Records how a thread draws `made`, a source or filter drawn by a function of the film's own. */
export const drawnByFunction = <A extends Pixels.Any>(made: A, form: Form): A => {
  forms.set(made, form)
  return made
}

/** How a thread draws a declared source or filter: none for one corte draws in Skia or on the GPU. */
export const formOf = (made: Pixels.Any): Form | undefined => forms.get(made)

/** The data a source's `load` made, encoded by its Schema, as a thread is sent it. */
export interface Sent {
  readonly encoded: unknown
}

/** What a prepared drawer sends a thread: the data its `load` made, none when it loads nothing. */
interface Movable {
  readonly data: Sent | undefined
}

const movable = new WeakMap<Pixels.Drawer | Pixels.FilterDrawer, Movable>()

/** Marks a prepared drawer as one a thread can draw, sent `data`, what its `load` made, encoded. */
export const movableDrawer = <D extends Pixels.Drawer | Pixels.FilterDrawer>(drawer: D, data: Sent | undefined): D => {
  movable.set(drawer, { data })
  return drawer
}

/**
 * Threads that draw sources: `fill` draws on one of them and answers whether it did. It doesn't
 * when a thread can't draw the source, and says why to whoever reports the render; the source is
 * drawn here instead. A source goes to them once it took `worth` or longer on each of a few draws
 * in a row here: one that draws faster draws here, where its pixels needn't travel.
 */
export interface Threads {
  readonly worth: Duration.Duration
  readonly fill: (
    source: string,
    canvas: Pixels.Canvas,
    params: unknown,
    job: Job,
    data: Sent | undefined,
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
const spread = <J extends Job>(threads: Threads, name: string, moving: Movable, here: Fill<J>): Fill<J> => {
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
      ? threads.fill(name, canvas, params, job, moving.data).pipe(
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
  const moving = movable.get(drawer)
  if (moving === undefined) return drawer
  const fill = spread<Extract<Job, { kind: "source" }>>(threads, name, moving, (canvas, params, { inputs }) =>
    drawer.fill(canvas, params, inputs),
  )
  return { fill: (canvas, params, inputs = new Map()) => fill(canvas, params, { kind: "source", inputs }) }
}

/** A prepared filter that moves to `threads` once it's slow, when a function of the film's own draws it. */
export const spreadFilter = (threads: Threads, name: string, drawer: Pixels.FilterDrawer): Pixels.FilterDrawer => {
  const moving = movable.get(drawer)
  if (moving === undefined) return drawer
  const fill = spread<Extract<Job, { kind: "filter" }>>(threads, name, moving, (canvas, params, { layer, placement }) =>
    drawer.fill(canvas, params, layer, placement),
  )
  return {
    fill: (canvas, params, layer, placement) => fill(canvas, params, { kind: "filter", layer, placement }),
    reach: drawer.reach,
  }
}
