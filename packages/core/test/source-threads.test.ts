import { expect, it } from "@effect/vitest"
import { Duration, Effect, Schema } from "effect"
import { Assets, Pixels } from "corte-video"
import * as SourceThreads from "../src/internal/source-threads.ts"
import { services } from "../../../tests/support.ts"

// When a render has threads, its assets send each source the film draws with a function of its own
// there once it's slow, with the data its `load` made, encoded, for a thread to draw with. corte's
// own filters, and shaders, which Skia draws, stay where they're prepared.

const Params = Schema.Struct({ shade: Schema.Int })

const Drawn = Pixels.source("Drawn", { params: Params, draw: ({ rgba }, { shade }) => rgba.fill(shade) })
const Loaded = Pixels.source("Loaded", {
  params: Params,
  load: Pixels.load(Schema.Struct({ boost: Schema.Int }), Effect.succeed({ boost: 2 })),
  draw: ({ rgba }, { shade }, _inputs, { boost }) => rgba.fill(shade + boost),
})
const Shaded = Pixels.shader("Shaded", {
  params: Schema.Struct({ shade: Schema.Finite }),
  sksl: `
  uniform float shade;
  half4 main(float2 p) { return half4(half(shade), 0, 0, 1); }
  `,
})

/** Threads that take any draw at once and note which source they were asked for, with the data sent. */
const noting = () => {
  const asked: Array<readonly [string, unknown]> = []
  const threads: SourceThreads.Threads = {
    // Every draw is worth a thread: a source goes there after three.
    worth: Duration.zero,
    fill: (source, canvas, _params, _job, data) =>
      Effect.sync(() => {
        asked.push([source, data?.encoded])
        canvas.rgba.fill(7)
        return true
      }),
  }
  return { asked, threads }
}

const canvas = () => ({ width: 2, height: 2, rgba: new Uint8Array(2 * 2 * 4) })

it.effect("send the film's sources to threads with their data, and keep shaders and corte's own filters here", () =>
  Effect.gen(function* () {
    const { asked, threads } = noting()
    const loaded = yield* Assets.load({ sources: [Drawn, Loaded, Shaded] }, { fps: 30, width: 2 }).pipe(
      Effect.provideService(SourceThreads.Threads, threads),
    )
    for (const name of ["Drawn", "Loaded", "Shaded"]) {
      const drawer = loaded.sources.get(name)
      expect(drawer).toBeDefined()
      for (let draw = 0; draw < 4; draw++) yield* drawer?.fill(canvas(), { shade: 1 }) ?? Effect.void
    }
    const dither = loaded.filters.get("Dither")
    const placement = { box: { left: 0, top: 0, width: 2, height: 2 }, scale: 1 }
    for (let draw = 0; draw < 4; draw++) {
      yield* dither?.fill(canvas(), { levels: 2 }, canvas(), placement) ?? Effect.void
    }
    expect(asked).toEqual([
      ["Drawn", undefined],
      ["Loaded", { boost: 2 }],
    ])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("draw every source here with its data without threads", () =>
  Effect.gen(function* () {
    const loaded = yield* Assets.load({ sources: [Drawn, Loaded] }, { fps: 30, width: 2 })
    const drawn = canvas()
    for (let draw = 0; draw < 4; draw++) yield* loaded.sources.get("Loaded")?.fill(drawn, { shade: 3 }) ?? Effect.void
    expect([...drawn.rgba.subarray(0, 4)]).toEqual([5, 5, 5, 5])
  }).pipe(Effect.scoped, Effect.provide(services)),
)
