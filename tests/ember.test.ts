import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Movie } from "corte-video"
import ember from "../examples/features/Ember.ts"
import { services } from "./support.ts"

it.effect("leaves the plume in flight when the wick goes dark, including after a seek", () =>
  Effect.gen(function* () {
    const film = yield* Film.prepare(ember, undefined)
    const grid = Effect.fnUntraced(function* (frame: number) {
      const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(frame))
      const density = layout.flatMap((node) => node.optics ?? []).find((optic) => optic.volume?.density)
        ?.volume?.density
      return density?.boundary === "grid" ? density : undefined
    })
    const later = yield* grid(60)
    const before = yield* grid(35)
    const cut = yield* grid(36)
    if (!before || !cut || !later) return yield* Effect.die("expected a smoke grid before, at and after extinction")
    expect(cut.low[1]).toBeCloseTo(before.low[1], 1)
    expect(cut.high[1]).toBeGreaterThan(before.high[1])
    expect(later.low[1]).toBeGreaterThan(cut.low[1] + 0.6)
    expect(yield* grid(95)).toBeUndefined()
    expect(yield* grid(60)).toEqual(later)
  }).pipe(Effect.provide(services)),
)
