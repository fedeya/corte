import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as RpcClient from "effect/rpc/RpcClient"
import * as RpcWorker from "effect/rpc/RpcWorker"
import * as BunWorker from "@effect/platform-bun/BunWorker"
import * as MovieInternal from "@corte/core/internal/movie"
import * as SourceThreads from "@corte/core/internal/source-threads"
import { Drawing, Film } from "./drawing.ts"

// A render draws its sources on threads, one frame's source on each, as many as frames are drawn
// at once: a source written in TypeScript runs on one core, and a render has them all. A thread
// starts the first time it's needed, loads the film's module, and stops a while after its last
// draw, so a film without such sources starts none.

// Bun's web `Worker`, which `BunWorker` drives: the workspace's types are Node's, which don't have it.
declare const Worker: new (url: URL) => { readonly terminate: () => void }

// The worker, from its source: a sibling of this module, built or not.
const workerUrl = new URL(`./source-worker.${import.meta.url.endsWith(".ts") ? "ts" : "js"}`, import.meta.url)

/** How many frames of each source a render drew on its threads, by name. */
export const Drawn = Context.Reference<ReadonlyMap<string, number>>("corte/cli/sources/Drawn", {
  defaultValue: () => new Map(),
})

const threads = (drawn: Map<string, number>) =>
  Effect.gen(function* () {
    const client = yield* RpcClient.make(Drawing)
    const fill: SourceThreads.Threads["fill"] = (source, canvas, params, inputs, placement) =>
      client
        .Draw({
          source,
          params,
          width: canvas.width,
          height: canvas.height,
          inputs: Array.from(inputs, ([name, input]) => ({ name, ...input })),
          ...(placement === undefined ? {} : { placement }),
        })
        .pipe(
          Effect.map((rgba) => {
            canvas.rgba.set(rgba)
            drawn.set(source, (drawn.get(source) ?? 0) + 1)
            return true
          }),
          // A thread that hasn't the source, or stopped, leaves it to the render's own.
          Effect.catchTags({ NotHere: () => Effect.succeed(false), RpcClientError: () => Effect.succeed(false) }),
        )
    // A 1080p frame's pixels take a few milliseconds to come back from a thread.
    const made: SourceThreads.Threads = { worth: Duration.millis(15), fill }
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
      return Layer.effect(SourceThreads.Threads, threads(drawn)).pipe(
        Layer.merge(Layer.succeed(Drawn, drawn)),
        Layer.provide(RpcClient.layerProtocolWorker({ minSize: 0, maxSize: size, timeToLive: "20 seconds" })),
        Layer.provide(BunWorker.layer(() => new Worker(workerUrl))),
        Layer.provide(RpcWorker.layerInitialMessage(Film, Effect.succeed({ film }))),
        Layer.orDie,
      )
    }),
  )
