// Writes the film's mixed soundtrack alone, as a WAV: `bun soundtrack.ts out/parts/soundtrack.wav`.
// A film rendered scene by scene gets one soundtrack laid under the joined picture, not seams.
// The GPU is there for a film with 3D or shaders: preparing it gets every source ready.
import { BunServices } from "@effect/platform-bun"
import { Composition, Movie, Pixels, Speech } from "corte"
import { Effect } from "effect"
import film from "./Film.ts"

const output = process.argv[2] ?? "soundtrack.wav"

Effect.runPromise(
  Effect.gen(function* () {
    const prepared = yield* Composition.prepare(film, undefined)
    yield* Movie.soundtrack({ prepared, output })
    console.log(`Wrote ${output}`)
  }).pipe(Effect.scoped, Effect.provide([Speech.layer(), Pixels.Gpu.layer]), Effect.provide(BunServices.layer)),
)
