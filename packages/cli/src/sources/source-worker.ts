import * as Cause from "effect/Cause"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as RpcServer from "effect/rpc/RpcServer"
import * as RpcWorker from "effect/rpc/RpcWorker"
import * as BunCrypto from "@effect/platform-bun/BunCrypto"
import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as BunServices from "@effect/platform-bun/BunServices"
import * as BunWorkerRunner from "@effect/platform-bun/BunWorkerRunner"
import * as Composition from "@corte/core/Composition"
import * as Pixels from "@corte/core/Pixels"
import * as Speech from "@corte/core/Speech"
import * as CompositionInternal from "@corte/core/internal/composition"
import * as SourceThreads from "@corte/core/internal/source-threads"
import { Drawing, Film, NotHere } from "./drawing.ts"

// A thread that draws a render's sources: it loads the film's module and, the first time it's asked
// for a source, prepares it from the film's composition by its name, with the services the film is
// provided, as the render's own thread did; then it draws it into canvases of its own. A source it
// can't prepare it says why, and the render draws it itself.

const said = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause)
  return Predicate.isError(error) ? error.message : String(error)
}

// The film's composition, ready to prepare its sources one by one, or why it isn't.
const sourcesOf = (film: string) =>
  Effect.tryPromise(() => import(film)).pipe(
    Effect.mapError(
      ({ cause }) => `the film didn't load on a thread: ${Predicate.isError(cause) ? cause.message : String(cause)}`,
    ),
    Effect.flatMap((module: unknown) => {
      const entry = Predicate.hasProperty(module, "default") ? module.default : undefined
      return Composition.isEntry(entry)
        ? entry[CompositionInternal.SourcesId].pipe(
            Effect.catchCause((cause) => Effect.fail(`the film's services didn't build on a thread: ${said(cause)}`)),
          )
        : Effect.fail("the film's module exports no entry as default on a thread")
    }),
  )

const Handlers = Drawing.toLayer(
  Effect.gen(function* () {
    const { film } = yield* RpcWorker.initialMessage(Film)
    const sources = yield* Effect.result(sourcesOf(film))
    // Each source prepared once on this thread, the first time a frame asks for it.
    const prepared = new Map<string, Deferred.Deferred<CompositionInternal.PreparedSource, NotHere>>()
    const prepare = (source: string) =>
      Effect.gen(function* () {
        if (sources._tag === "Failure") return yield* new NotHere({ source, why: sources.failure })
        const made = yield* sources
          .success(source)
          .pipe(
            Effect.catchCause((cause) =>
              Effect.fail(new NotHere({ source, why: `preparing it on a thread failed: ${said(cause)}` })),
            ),
          )
        if (made === undefined) {
          return yield* new NotHere({
            source,
            why: `the film's composition declares no source "${source}" in assets.sources`,
          })
        }
        if (!SourceThreads.isMovable(made.drawer)) {
          return yield* new NotHere({ source, why: "corte draws it in Skia or on the GPU, on the render's own thread" })
        }
        return made
      })
    const preparedOf = (source: string) =>
      Effect.suspend(() => {
        const known = prepared.get(source)
        if (known !== undefined) return Deferred.await(known)
        const deferred = Deferred.makeUnsafe<CompositionInternal.PreparedSource, NotHere>()
        prepared.set(source, deferred)
        return Deferred.into(prepare(source), deferred).pipe(Effect.andThen(Deferred.await(deferred)))
      })
    return Drawing.of({
      Draw: ({ source, params, width, height, job }) =>
        Effect.gen(function* () {
          const made = yield* preparedOf(source)
          const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
          // `fill` taken out of the drawer: the lint takes a call to `.fill` for an array's.
          if (job.kind === "source" && made.kind === "source") {
            const { fill } = made.drawer
            yield* fill(canvas, params, new Map(job.inputs.map((input) => [input.name, input])))
          } else if (job.kind === "filter" && made.kind === "filter") {
            const { fill } = made.drawer
            yield* fill(canvas, params, job.layer, job.placement)
          } else {
            return yield* new NotHere({
              source,
              why: `the film declares "${source}" as a ${made.kind}, drawn as a ${job.kind}`,
            })
          }
          return canvas.rgba
        }),
    })
  }),
)

RpcServer.layer(Drawing).pipe(
  Layer.provide(Handlers),
  Layer.provide(RpcServer.layerProtocolWorkerRunner),
  Layer.provide(BunWorkerRunner.layer),
  // What the command provides a film, as `corte` does: nothing opens until a source uses it.
  Layer.provide([Speech.layer(), Pixels.Gpu.layer]),
  Layer.provide([BunServices.layer, BunCrypto.layerDigest, FetchHttpClient.layer]),
  Layer.launch,
  BunRuntime.runMain,
)
