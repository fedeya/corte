import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"
import * as RpcServer from "effect/rpc/RpcServer"
import * as RpcWorker from "effect/rpc/RpcWorker"
import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as BunWorkerRunner from "@effect/platform-bun/BunWorkerRunner"
import * as Composition from "@corte/core/Composition"
import type * as Pixels from "@corte/core/Pixels"
import * as CompositionInternal from "@corte/core/internal/composition"
import * as SourceThreads from "@corte/core/internal/source-threads"
import { Drawing, Film, NeedsData, NotHere } from "./drawing.ts"

// A thread that draws a render's sources: it loads the film's module, finds the source it's asked
// for among the composition's declared ones, and draws it with the data the render's own thread
// loaded, sent once, encoded. It builds none of the film's services and runs no `load`: what a
// source needs first was made once, where the film was prepared.

// The sources the film's composition declares, or why the thread can't have them.
const declaredIn = (film: string) =>
  Effect.tryPromise(() => import(film)).pipe(
    Effect.mapError(
      ({ cause }) => `the film didn't load on a thread: ${Predicate.isError(cause) ? cause.message : String(cause)}`,
    ),
    Effect.flatMap((module: unknown) => {
      const entry = Predicate.hasProperty(module, "default") ? module.default : undefined
      return Composition.isEntry(entry)
        ? Effect.succeed(entry[CompositionInternal.SourcesId])
        : Effect.fail("the film's module exports no entry as default on a thread")
    }),
  )

type Bound =
  | { readonly kind: "source"; readonly fill: Pixels.Drawer["fill"] }
  | { readonly kind: "filter"; readonly fill: Pixels.FilterDrawer["fill"] }

const Handlers = Drawing.toLayer(
  Effect.gen(function* () {
    const { film } = yield* RpcWorker.initialMessage(Film)
    const declared = yield* Effect.result(declaredIn(film))
    // Each source bound to its data once on this thread, the first time a frame asks for it.
    const bound = new Map<string, Bound>()
    const bind = (source: string, data: SourceThreads.Sent | undefined) =>
      Effect.gen(function* () {
        const known = bound.get(source)
        if (known !== undefined) return known
        if (declared._tag === "Failure") {
          return yield* new NotHere({ source, reason: "film_not_loaded", message: declared.failure })
        }
        const made = declared.success.find((one) => one.name === source)
        if (made === undefined) {
          return yield* new NotHere({
            source,
            reason: "not_declared",
            message: `the film's composition declares no source "${source}" in assets.sources`,
          })
        }
        const form = SourceThreads.formOf(made)
        if (form === undefined) {
          return yield* new NotHere({
            source,
            reason: "not_movable",
            message: "corte draws it in Skia or on the GPU, on the render's own thread",
          })
        }
        if (form.loads && data === undefined) return yield* new NeedsData({ source })
        const failed = (message: string) => new NotHere({ source, reason: "data_not_decoded", message })
        const ready: Bound =
          form.kind === "source"
            ? { kind: "source", fill: yield* Effect.mapError(form.bind(data), failed) }
            : { kind: "filter", fill: yield* Effect.mapError(form.bind(data), failed) }
        bound.set(source, ready)
        return ready
      })
    return Drawing.of({
      Draw: ({ source, params, width, height, job, data }) =>
        Effect.gen(function* () {
          const ready = yield* bind(source, data)
          const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
          // `fill` taken out first: the lint takes a call to `.fill` for an array's.
          if (job.kind === "source" && ready.kind === "source") {
            const { fill } = ready
            yield* fill(canvas, params, new Map(job.inputs.map((input) => [input.name, input])))
          } else if (job.kind === "filter" && ready.kind === "filter") {
            const { fill } = ready
            yield* fill(canvas, params, job.layer, job.placement)
          } else {
            return yield* new NotHere({
              source,
              reason: "kind_mismatch",
              message: `the film declares "${source}" as a ${ready.kind}, drawn as a ${job.kind}`,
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
  Layer.launch,
  BunRuntime.runMain,
)
