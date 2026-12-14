import { BunRuntime } from "@effect/platform-bun"
import { Clock, Console, Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { Physics, Video } from "corte-video"

// What a simulated pile costs: loading the engine, simulating it once, keeping its records and
// reading one moment of it, at a few sizes. Run: bun benchmarks/physics.ts

const crate = { width: 0.5, height: 0.5, depth: 0.5 }

// `count` crates dropped in a loose column of five across onto a floor, for ten seconds.
const pile = (count: number) =>
  ({
    length: "10 seconds",
    bodies: {
      floor: { kind: "fixed", shape: { kind: "box", width: 60, height: 0.2, depth: 60 }, position: [0, -0.1, 0] },
      crates: Array.from({ length: count }, (_, i) => ({
        kind: "dynamic" as const,
        shape: { kind: "box" as const, ...crate },
        position: [(i % 5) * 0.55 - 1.1, 0.3 + Math.floor(i / 25) * 0.6, (Math.floor(i / 5) % 5) * 0.55 - 1.1] as const,
        rotation: [0, (i * 37) % 90, 0] as const,
      })),
    },
  }) satisfies Physics.World<Physics.Bodies>

const megabytes = (bytes: number) => Math.round((bytes / 2 ** 20) * 10) / 10

const main = Effect.gen(function* () {
  const loading = yield* Clock.currentTimeMillis
  const engine = yield* Layer.build(Physics.layer)
  yield* Console.log(`engine loaded in ${(yield* Clock.currentTimeMillis) - loading} ms`)
  for (const count of [10, 100, 500]) {
    const heap = process.memoryUsage().rss
    const started = performance.now()
    // From the start of a film: a test clock stands in for the timeline's.
    const made = yield* Physics.simulate(pile(count)).pipe(Effect.provide(engine), Effect.provide(TestClock.layer()))
    const simulated = performance.now() - started
    const kept = process.memoryUsage().rss - heap
    // Reading a moment: frames all over the ten seconds, in a shuffled order.
    const moments = Array.from({ length: 300 }, (_, i) =>
      Video.makeNow({ age: ((i * 7919) % 300) / 30, fps: 30, length: "10 seconds" }),
    )
    const reading = performance.now()
    for (const now of moments) Physics.at(made, now)
    const read = (performance.now() - reading) / moments.length
    yield* Console.log(
      `${count} crates · 1200 steps at 120 a second: simulated in ${Math.round(simulated)} ms, ` +
        `${megabytes(1201 * (count + 1) * 7 * 4)} MB of records (process grew ${megabytes(kept)} MB), ` +
        `one moment read in ${Math.round(read * 1000)} µs, ${made.contacts.length} contacts`,
    )
  }
})

BunRuntime.runMain(main.pipe(Effect.scoped))
