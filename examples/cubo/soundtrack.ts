// Writes Cubo's mixed soundtrack alone, as a WAV: `bun examples/cubo/soundtrack.ts out/cubo.wav`.
// A film rendered in parts, scene by scene, gets one soundtrack, not seams.
import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Composition, Movie, Pixels } from "corte"
import { Console, Effect, Layer } from "effect"
import Cubo from "./Cubo.ts"

const output = process.argv[2] ?? "cubo.wav"

BunRuntime.runMain(
  Effect.gen(function* () {
    const prepared = yield* Composition.prepare(Cubo, undefined)
    yield* Movie.soundtrack({ prepared, output })
    yield* Console.log(`Wrote ${output}`)
  }).pipe(Effect.scoped, Effect.provide(Pixels.Gpu.layer.pipe(Layer.provideMerge(BunServices.layer)))),
)
