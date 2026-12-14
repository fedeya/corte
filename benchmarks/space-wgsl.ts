import { Effect } from "effect"
import { Film } from "corte-video"
import { services, skiaOver } from "../tests/support.ts"
import { film } from "../examples/features/Fields.ts"

// One seeded field shared by a material and a camera effect through Space.wgsl (issue #573):
// examples/features/Fields.ts at 1920 by 1080, with the field and with plain programs.
//
// It prints how long the first frame of each shot takes, shader compilation included, then the
// mean of warm frames drawn and read back, and checks that frames drawn in order, alone and
// shuffled four at a time come out the same.
//
//   bun benchmarks/space-wgsl.ts

const hash = (rgba: Uint8Array) => {
  let h = 2_166_136_261
  for (const byte of rgba) h = Math.imul(h ^ byte, 16_777_619)
  return h >>> 0
}

const run = (field: boolean) =>
  Effect.gen(function* () {
    const prepared = yield* Film.prepare(film, { field })
    const { look } = yield* skiaOver(prepared.assets)
    const draw = (index: number) =>
      Effect.flatMap(prepared.sceneAt(Film.FrameIndex.make(index)), look).pipe(Effect.map((frame) => frame.pixels))
    const timed = Effect.fnUntraced(function* (index: number) {
      const start = performance.now()
      const pixels = yield* draw(index)
      return { ms: performance.now() - start, pixels }
    })
    const label = field ? "field" : "plain"
    for (const [shot, first] of [
      ["Steelwork", 0],
      ["Mirage", 96],
    ] as const) {
      const cold = yield* timed(first)
      const warm: Array<number> = []
      for (let k = 1; k <= 40; k++) warm.push((yield* timed(first + k)).ms)
      warm.sort((a, b) => a - b)
      const median = warm[warm.length >> 1] ?? 0
      const mean = warm.reduce((a, b) => a + b, 0) / warm.length
      console.log(
        `${label.padEnd(6)} ${shot.padEnd(10)} first frame ${cold.ms.toFixed(1)} ms · warm median ${median.toFixed(1)} ms, mean ${mean.toFixed(1)} ms over ${warm.length}`,
      )
    }
    if (!field) return
    const frames = [10, 40, 70, 100, 130, 160, 190]
    const inOrder = yield* Effect.forEach(frames, (k) => draw(k).pipe(Effect.map(hash)))
    const alone = hash(yield* draw(130))
    const shuffled = yield* Effect.forEach(
      frames.map((_, i) => (i * 3) % frames.length),
      (i) => draw(frames[i] ?? 0).pipe(Effect.map((rgba) => [i, hash(rgba)] as const)),
      { concurrency: 4 },
    )
    const same = shuffled.every(([i, value]) => inOrder[i] === value) && alone === inOrder[4]
    console.log(`7 frames in order, one alone and all shuffled four at a time: ${same ? "the same" : "DIFFERENT"}`)
  })

await Effect.runPromise(
  Effect.gen(function* () {
    for (const field of [false, true, false, true]) yield* run(field)
  }).pipe(Effect.scoped, Effect.provide(services)),
)
