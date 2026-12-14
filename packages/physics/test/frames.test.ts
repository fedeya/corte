import { expect, layer } from "@effect/vitest"
import { Effect, Layer, Stream } from "effect"
import { Digest } from "effect/crypto"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { type Film, Movie, Skia } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

// Frame 500 of a film whose crates fall, hit and stack, drawn on real pixels: alone, after a later
// frame, after every frame before it, among frames drawn at once and in processes of their own.
const film = new URL("./fixtures/film.ts", import.meta.url).pathname
const hasher = new URL("./fixtures/frame.ts", import.meta.url).pathname

const hash = (rgba: Uint8Array) => Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, rgba))

const drawn = <E>(prepared: Film.Prepared<E>, startFrame: number, durationInFrames: number, concurrency = 1) =>
  Movie.frames(prepared, { span: { startFrame, durationInFrames }, concurrency }).pipe(
    Stream.mapEffect(({ frame, rgba }) => Effect.map(hash(rgba), (digest) => ({ frame, digest }))),
    Stream.runCollect,
  )

const digestOf = (frames: ReadonlyArray<{ readonly frame: number; readonly digest: string }>, frame: number) =>
  frames.find((each) => each.frame === frame)?.digest

layer(Layer.mergeAll(Skia.layer.pipe(Layer.provideMerge(services)), Digest.layerWebCrypto))("Physics frames", (it) => {
  it.effect.skipIf(!spaceReady)(
    "draws frame 500 the same alone, after seeking back, in sequence, in parallel and in other processes",
    () =>
      Effect.gen(function* () {
        const alone = digestOf(yield* drawn(yield* Movie.open(film), 500, 1), 500)
        expect(alone).toMatch(/^[0-9a-f]{64}$/)

        // A later frame first, then back to 500, in the same preparation.
        const seeking = yield* Movie.open(film)
        yield* drawn(seeking, 590, 1)
        yield* drawn(seeking, 20, 1)
        expect(digestOf(yield* drawn(seeking, 500, 1), 500)).toBe(alone)

        // Every frame from the start, one at a time, in order.
        expect(digestOf(yield* drawn(yield* Movie.open(film), 0, 501), 500)).toBe(alone)

        // Frames 480 to 520 drawn eight at a time.
        expect(digestOf(yield* drawn(yield* Movie.open(film), 480, 41, 8), 500)).toBe(alone)

        // Two processes of their own, at once, each preparing the film and simulating it again.
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const others = yield* Effect.forEach(
          [0, 1],
          () => spawner.string(ChildProcess.make("bun", [hasher, film, "500"])),
          { concurrency: "unbounded" },
        )
        expect(others.map((out) => out.trim())).toEqual([alone, alone])
      }).pipe(Effect.scoped),
    180_000,
  )
})
