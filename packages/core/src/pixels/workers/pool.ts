import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as RpcClient from "effect/rpc/RpcClient"
import * as RpcWorker from "effect/rpc/RpcWorker"
import * as BunWorker from "@effect/platform-bun/BunWorker"
import * as MovieInternal from "../../render/plan.ts"
import * as SourceThreads from "../threads.ts"
import { Drawing, FilmUrl, type KeptReason, NotHere } from "./drawing.ts"

// A render draws its sources on threads, one frame's source on each, as many as frames are drawn
// at once: a source written in TypeScript runs on one core, and a render has them all. A thread
// starts the first time it's needed, loads the film's module, prepares each source it's asked for
// from the film, and stops a while after its last draw, so a film without such
// sources starts none.

// Bun's web `Worker`, which `BunWorker` drives: the workspace's types are Node's, which don't have it.
declare const Worker: typeof globalThis extends { Worker: infer Constructor }
  ? Constructor
  : new (url: URL) => { readonly terminate: () => void }

// The worker, from its source: a sibling of this module, built or not.
const workerUrl = new URL(`./source-worker.${import.meta.url.endsWith(".ts") ? "ts" : "js"}`, import.meta.url)

/** How many frames of each source a render drew on its threads, by name. */
export const Drawn = Context.Reference<ReadonlyMap<string, number>>("corte/cli/sources/Drawn", {
  defaultValue: () => new Map(),
})

/** Why a source slow enough for threads drew on the render's own thread: a reason, and it in words. */
export interface KeptHere {
  readonly reason: KeptReason
  readonly message: string
}

/** The sources slow enough for threads that a thread couldn't draw, by name, with why. */
export const Kept = Context.Reference<ReadonlyMap<string, KeptHere>>("corte/cli/sources/Kept", {
  defaultValue: () => new Map(),
})

const jobOf = (job: SourceThreads.Job) =>
  job.kind === "source"
    ? {
        kind: job.kind,
        inputs: Array.from(job.inputs, ([name, { width, height, rgba }]) => ({ name, width, height, rgba })),
      }
    : {
        kind: job.kind,
        layer: { width: job.layer.width, height: job.layer.height, rgba: job.layer.rgba },
        placement: { box: job.placement.box, scale: job.placement.scale },
      }

const threads = (drawn: Map<string, number>, kept: Map<string, KeptHere>) =>
  Effect.gen(function* () {
    const client = yield* RpcClient.make(Drawing)
    // A thread that can't draw the source leaves it to the render's own, which says why.
    const keep = (source: string, why: KeptHere) =>
      Effect.sync(() => {
        kept.set(source, why)
        return false
      })
    const fill: SourceThreads.Threads["fill"] = (source, canvas, params, job, data) => {
      const payload = { source, params, width: canvas.width, height: canvas.height, job: jobOf(job) }
      // The data goes to a thread only when it asks: each thread keeps it once it has it.
      const draw = client
        .Draw(payload)
        .pipe(
          Effect.catchTag("NeedsData", (asked) =>
            data === undefined
              ? Effect.fail(
                  new NotHere({ source, reason: "thread_failed", message: `${asked.source} loads no data to send` }),
                )
              : client.Draw({ ...payload, data }),
          ),
        )
      return draw.pipe(
        Effect.map((rgba) => {
          canvas.rgba.set(rgba)
          drawn.set(source, (drawn.get(source) ?? 0) + 1)
          return true
        }),
        Effect.catchTags({
          NotHere: ({ reason, message }) => keep(source, { reason, message }),
          NeedsData: () =>
            keep(source, { reason: "thread_failed", message: "a thread asked twice for the data it was sent" }),
          RpcClientError: ({ message }) =>
            keep(source, { reason: "thread_failed", message: `a thread stopped: ${message}` }),
        }),
      )
    }
    // A 1080p frame's pixels take a few milliseconds to come back from a thread.
    const made: SourceThreads.Threads = {
      worth: Duration.millis(15),
      fill,
      definitions: new Map(),
      unavailable: (source) =>
        kept.set(source, {
          reason: "not_declared",
          message: `Define "${source}" once at module scope to draw it on workers`,
        }),
    }
    return made
  })

/**
 * Threads for a render of the film in `file` that draws `concurrency` frames at once, by default one
 * per core: none when it draws one at a time.
 */
export const layer = (file: string, concurrency: number | undefined): Layer.Layer<never, never, Path.Path> =>
  Layer.unwrap(
    Effect.gen(function* () {
      const size = concurrency ?? (yield* MovieInternal.defaultConcurrency)
      if (size <= 1) return Layer.empty
      const path = yield* Path.Path
      const film = (yield* path.toFileUrl(path.resolve(file)).pipe(Effect.orDie)).href
      const drawn = new Map<string, number>()
      const kept = new Map<string, KeptHere>()
      return Layer.effect(SourceThreads.Threads, threads(drawn, kept)).pipe(
        Layer.merge(Layer.succeed(Drawn, drawn)),
        Layer.merge(Layer.succeed(Kept, kept)),
        Layer.provide(RpcClient.layerProtocolWorker({ minSize: 0, maxSize: size, timeToLive: "20 seconds" })),
        Layer.provide(BunWorker.layer(() => new Worker(workerUrl))),
        Layer.provide(RpcWorker.layerInitialMessage(FilmUrl, Effect.succeed({ film }))),
        Layer.orDie,
      )
    }),
  )
