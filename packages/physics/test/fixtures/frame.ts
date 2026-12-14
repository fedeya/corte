import { BunRuntime } from "@effect/platform-bun"
import { Console, Effect, Layer, Stream } from "effect"
import { Digest } from "effect/crypto"
import { Movie, Skia } from "corte-video"
import { services } from "../../../../tests/support.ts"

// One frame of the film, drawn in a process of its own: the hash of its pixels, to compare.
const [entry = "", frame = "500"] = process.argv.slice(2)
const main = Effect.gen(function* () {
  const prepared = yield* Movie.open(entry)
  const drawn = yield* Movie.frames(prepared, { span: { startFrame: Number(frame), durationInFrames: 1 } }).pipe(
    Stream.runHead,
  )
  const rgba = drawn._tag === "Some" ? drawn.value.rgba : new Uint8Array()
  yield* Console.log(yield* Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, rgba)))
})

BunRuntime.runMain(
  main.pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(Skia.layer.pipe(Layer.provideMerge(services)), Digest.layerWebCrypto)),
  ),
)
