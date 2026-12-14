import { BunRuntime } from "@effect/platform-bun"
import { Console, Effect, Layer } from "effect"
import { Digest } from "effect/crypto"
import { TestClock } from "effect/testing"
import { Physics } from "corte-video"
import { everything } from "./read.ts"
import { world } from "./world.ts"

// The tests' world, simulated in a process of its own from the start of a film: the hash of
// everything a film can read of it, to compare.
const main = Effect.gen(function* () {
  const made = yield* Physics.simulate(world)
  const text = new TextEncoder().encode(everything(made))
  yield* Console.log(yield* Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, text)))
})

BunRuntime.runMain(main.pipe(Effect.provide(Layer.mergeAll(Physics.layer, Digest.layerWebCrypto, TestClock.layer()))))
