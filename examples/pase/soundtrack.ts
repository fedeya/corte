// Writes Pase's mixed soundtrack alone, as a WAV: `bun examples/pase/soundtrack.ts out/pase.wav`.
// A film rendered in parts, scene by scene, gets one soundtrack, not seams.
import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Composition, Movie, Pixels } from "corte"
import { Console, Effect, Layer } from "effect"
import Pase from "./Pase.ts"

const output = process.argv[2] ?? "pase.wav"

BunRuntime.runMain(
  Effect.gen(function* () {
    const prepared = yield* Composition.prepare(Pase, undefined)
    yield* Movie.soundtrack({ prepared, output })
    yield* Console.log(`Wrote ${output}`)
  }).pipe(Effect.scoped, Effect.provide(Pixels.Gpu.layer.pipe(Layer.provideMerge(BunServices.layer)))),
)
