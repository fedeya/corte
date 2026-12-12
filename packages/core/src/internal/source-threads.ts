import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Semaphore from "effect/Semaphore"
import type * as Pixels from "../pixels.ts"

// Sources drawn on other threads, and filters, which draw as sources do. A `Pixels.source` or a
// `Pixels.filter` loads what it needs once, on the render's own thread, as data its Schema
// describes, and draws with a pure function of its params, that data and its inputs: a thread
// that loads the same module finds a unique definition, is sent the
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

// A worker imports just one entry. Collect its module-level drawings during that
// import only. The main thread also checks the actual definition by identity:
// another module, an ambiguous name or a new closure stays on the main thread.
const imports = Semaphore.makeUnsafe(1)
let collecting: Map<string, Form | undefined> | undefined
export const drawnByFunction = (name: string, form: Form): Form => {
  if (collecting !== undefined) collecting.set(name, collecting.has(name) ? undefined : form)
  return form
}

export const importing = <A, E, R>(load: Effect.Effect<A, E, R>) =>
  imports.withPermits(1)(
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const captured = new Map<string, Form | undefined>()
        collecting = captured
        return captured
      }),
      (captured) => Effect.map(load, (module) => ({ module, captured })),
      () =>
        Effect.sync(() => {
          collecting = undefined
        }),
    ),
  )

export const discover = <A, E, R>(load: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Threads, (threads) => {
    if (threads?.definitions === undefined) return load
    const definitions = threads.definitions
    return Effect.map(importing(load), ({ module, captured }) => {
      for (const [name, form] of captured) if (form !== undefined) definitions.set(name, form)
      return module
    })
  })

/** The data a source's `load` made, encoded by its Schema, as a thread is sent it. */
export interface Sent {
  readonly encoded: unknown
}

/** What a prepared drawer sends a thread: the data its `load` made, none when it loads nothing. */
interface Movable {
  readonly form: Form
  readonly data: Sent | undefined
}

const movable = new WeakMap<Pixels.Drawer | Pixels.FilterDrawer, Movable>()

/** Marks a prepared drawer as one a thread can draw, sent `data`, what its `load` made, encoded. */
export const movableDrawer = <D extends Pixels.Drawer | Pixels.FilterDrawer>(
  drawer: D,
  data: Sent | undefined,
  form: Form,
): D => {
  movable.set(drawer, { data, form })
  return drawer
}

/**
 * Threads that draw sources: `fill` draws on one of them and answers whether it did. It doesn't
 * when a thread can't draw the source, and says why to whoever reports the render; the source is
 * drawn here instead. A source goes to them once it took `worth` or longer on each of a few draws
 * in a row here: one that draws faster draws here, where its pixels needn't travel.
 */
export interface Threads {
  readonly definitions?: Map<string, Form>
  readonly unavailable?: (source: string) => void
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
  const there = (canvas: Pixels.Canvas, params: unknown, job: J) => {
    if (threads.definitions !== undefined && threads.definitions.get(name) !== moving.form) {
      threads.unavailable?.(name)
      return Effect.succeed(false)
    }
    return threads.fill(name, canvas, params, job, moving.data)
  }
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
      ? there(canvas, params, job).pipe(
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
