import { BunRuntime } from "@effect/platform-bun"
import { Console, Effect, Layer } from "effect"
import { Digest } from "effect/crypto"
import { TestClock } from "effect/testing"
import { Physics } from "corte-video"
import { readings, run, sizes } from "./mechanism.ts"

// The tests' mechanism, simulated in a process of its own: the hash of what a film reads of it.
const main = Effect.gen(function* () {
  const made = yield* run(sizes)
  const read = yield* readings(
    made,
    Array.from({ length: 121 }, (_, frame) => frame),
  )
  const { stops } = yield* Physics.joint(made, "piston", "slide")
  const text = new TextEncoder().encode(JSON.stringify([read, stops]))
  yield* Console.log(yield* Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, text)))
})

BunRuntime.runMain(main.pipe(Effect.provide(Layer.mergeAll(Physics.layer, Digest.layerWebCrypto, TestClock.layer()))))
