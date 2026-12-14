import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Space, Video } from "corte-video"

// What the type checker refuses at a simulation's call sites. Each function below only compiles:
// it's never run.

const Sparks = Space.simulation("Sparks", {
  params: Schema.Struct({ seed: Schema.Finite }),
  attributes: { home: { size: 3 } },
  state: { position: { size: 3, bounds: { low: [-1, -1, -1], high: [1, 1, 1] } }, heat: { size: 1 } },
  init: "output.position = attributes.home;",
  update: "output.heat = state.heat * 0.9;",
})

const home = new Float32Array(30)
const now = Video.makeNow({ age: 0, fps: 24, length: "1 second" })

export const runs = Effect.gen(function* () {
  const sparks = yield* Sparks.simulate({ seed: 1 }, { home, rate: 60, length: "2 seconds" })
  const state = Space.sample(sparks, now)
  // Each field is a column of its declared size.
  const position: Space.Computed<3> = state.position
  const heat: Space.Computed<1> = state.heat
  // @ts-expect-error a field of one float is no column of three
  const wrong: Space.Computed<3> = state.heat
  // @ts-expect-error a field the state doesn't declare
  void state.colour
  // Parameters can follow each step's moment.
  yield* Sparks.simulate((step) => ({ seed: step.age }), { home, rate: 60, length: "2 seconds" })
  // @ts-expect-error a function of the step's moment gives only the parameters the program declares
  yield* Sparks.simulate((step) => ({ seed: step.age, gust: 3 }), { home, rate: 60, length: "2 seconds" })
  // @ts-expect-error an option a run doesn't take
  yield* Sparks.simulate({ seed: 1 }, { home, rate: 60, length: "2 seconds", fps: 30 })
  // @ts-expect-error a parameter the program doesn't declare
  yield* Sparks.simulate({ seed: 1, wind: 2 }, { home, rate: 60, length: "2 seconds" })
  // @ts-expect-error the attributes the program declares
  yield* Sparks.simulate({ seed: 1 }, { count: 10, rate: 60, length: "2 seconds" })
  // @ts-expect-error a run needs its length
  yield* Sparks.simulate({ seed: 1 }, { home, rate: 60 })
  return [position, heat, wrong]
})

export const programs = () => {
  const Free = Space.simulation("Free", {
    params: Schema.Struct({}),
    state: { position: { size: 3 } },
    init: "",
    update: "",
  })
  // @ts-expect-error a run without attributes says how many elements it has
  void Free.simulate({}, { rate: 30, length: "1 second" })
  Space.simulation("Open", {
    params: Schema.Struct({}),
    // @ts-expect-error an open record can't say which fields the state has
    state: {} as Record<string, { readonly size: 3 }>,
    init: "",
    update: "",
  })
  // A simulation is what `.simulate` makes, never something a film builds.
  // @ts-expect-error the program isn't a simulation
  const notRun: Space.Simulation<{ position: 3 }> = Free
  void notRun
  Space.simulation("Box", {
    params: Schema.Struct({}),
    // @ts-expect-error bounds hold one number a component
    state: { position: { size: 3, bounds: { low: [0, 0], high: [1, 1] } } },
    init: "",
    update: "",
  })
}

it("types a simulation's call sites", () => {
  expect(Effect.isEffect(runs)).toBe(true)
  expect(typeof programs).toBe("function")
})
