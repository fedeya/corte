import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as RpcServer from "effect/rpc/RpcServer"
import * as RpcWorker from "effect/rpc/RpcWorker"
import * as BunRuntime from "@effect/platform-bun/BunRuntime"
import * as BunWorkerRunner from "@effect/platform-bun/BunWorkerRunner"
import * as SourceThreads from "@corte/core/internal/source-threads"
import { Drawing, Film, NotHere } from "./drawing.ts"

// A thread that draws a render's sources: it loads the film's module, which makes its sources as
// it loads, and draws the ones a render asks for by name into canvases of its own. A module that
// doesn't load here has none of them, and the render draws them itself.

const Handlers = Drawing.toLayer(
  Effect.gen(function* () {
    const loaded = yield* RpcWorker.initialMessage(Film).pipe(
      Effect.flatMap(({ film }) => Effect.tryPromise(() => import(film))),
      Effect.isSuccess,
    )
    return Drawing.of({
      Draw: ({ source, params, width, height, inputs, placement }) => {
        const found = loaded ? SourceThreads.find(source) : undefined
        if (found === undefined) return Effect.fail(new NotHere({ source }))
        const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
        return found
          .draw(canvas, params, new Map(inputs.map((input) => [input.name, input])), placement)
          .pipe(Effect.as(canvas.rgba))
      },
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
