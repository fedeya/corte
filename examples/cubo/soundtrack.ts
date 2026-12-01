// Writes Cubo's mixed soundtrack alone, as a WAV: `bun examples/cubo/soundtrack.ts out/cubo.wav`.
// A film rendered in parts, scene by scene, gets one soundtrack, not seams.
import { BunServices } from "@effect/platform-bun"
import { Composition, Movie, Pixels } from "corte"
import { Effect } from "effect"
import Cubo from "./Cubo.ts"

const output = process.argv[2] ?? "cubo.wav"

Effect.runPromise(
  Effect.gen(function* () {
    const prepared = yield* Composition.prepare(Cubo, undefined)
    yield* Movie.soundtrack({ prepared, output })
    console.log(`Wrote ${output}`)
  }).pipe(Effect.scoped, Effect.provide(Pixels.Gpu.layer), Effect.provide(BunServices.layer)),
)
