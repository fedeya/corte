// Writes the film's mixed soundtrack alone, as a WAV: `bun soundtrack.ts out/parts/soundtrack.wav`.
// A film rendered scene by scene gets one soundtrack laid under the joined picture, not seams.
// The GPU is there for a film with 3D or shaders: preparing it gets every source ready.
import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Composition, Movie, Pixels, Speech } from "corte-video"
import { Console, Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import film from "./Film.ts"

const output = process.argv[2] ?? "soundtrack.wav"

BunRuntime.runMain(
  Effect.gen(function* () {
    const prepared = yield* Composition.prepare(film)
    yield* Movie.soundtrack(prepared, { output })
    yield* Console.log(`Wrote ${output}`)
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(Speech.layer(), Pixels.Gpu.layer).pipe(
        Layer.provideMerge(Layer.merge(BunServices.layer, FetchHttpClient.layer)),
      ),
    ),
  ),
)
