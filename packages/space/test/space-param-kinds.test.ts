import { describe, expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Schema } from "effect"
import { Film, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { shapeOf, wgslType } from "../../core/src/pixels/uniforms.ts"

describe("parameter types", () => {
  it("reads each schema as the WGSL type it holds", () => {
    const type = (schema: Schema.Top) => {
      const shape = shapeOf(schema.ast)
      return shape === undefined ? undefined : wgslType(shape)
    }
    const two = <S extends Schema.Top>(of: S) => Schema.Tuple([of, of])
    expect(type(Schema.Finite)).toBe("f32")
    expect(type(Schema.Int)).toBe("i32")
    expect(type(Schema.Int.check(Schema.isUint32()))).toBe("u32")
    expect(type(Schema.Int.check(Schema.isInt32()))).toBe("i32")
    // A minimum only checks values: the type stays what the number is.
    expect(type(Schema.Natural)).toBe("i32")
    expect(type(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })))).toBe("i32")
    expect(type(Schema.Boolean)).toBe("bool")
    expect(type(Schema.String)).toBe("vec3f")
    expect(type(two(Schema.Int))).toBe("vec2i")
    const uint = Schema.Int.check(Schema.isUint32())
    expect(type(Schema.Tuple([uint, uint, uint]))).toBe("vec3u")
    expect(type(two(Schema.Boolean))).toBe("vec2<bool>")
    expect(type(Space.Matrix)).toBe("mat4x4f")
    expect(type(two(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])))).toBe("mat2x3f")
    // What the GPU can't hold as one parameter.
    expect(type(two(two(Schema.Int)))).toBeUndefined()
    expect(type(Schema.Tuple([Schema.Finite, Schema.Int]))).toBeUndefined()
    expect(type(Schema.Array(Schema.Finite))).toBeUndefined()
  })

  it("makes the matrix that does what a placement does", () => {
    const place = { position: [1, 2, 3], rotation: [0, 90, 0] } as const
    const m = Space.matrix([place])
    const point = [0.5, 0, 0] as const
    const moved = [0, 1, 2].map((row) =>
      m.reduce((sum, column, i) => sum + (column[row] ?? 0) * (i === 3 ? 1 : (point[i] ?? 0)), 0),
    )
    const expected = Space.placement([place])(point)
    moved.forEach((value, i) => expect(value).toBeCloseTo(expected[i] ?? 0, 6))
    // And with only `in`, the way back.
    const back = Space.matrix([], { in: [place] })
    const home = [0, 1, 2].map((row) =>
      back.reduce((sum, column, i) => sum + (column[row] ?? 0) * (i === 3 ? 1 : (expected[i] ?? 0)), 0),
    )
    home.forEach((value, i) => expect(value).toBeCloseTo(point[i] ?? 0, 6))
  })

  it.effect("refuses whole numbers a u32 can't hold, saying what to give", () =>
    Effect.gen(function* () {
      const Tally = Space.simulation("Tally", {
        params: Schema.Struct({ total: Schema.Int.check(Schema.isUint32()) }),
        state: { value: { size: 1 } },
        init: Space.wgsl`output.value = f32(params.total);`,
        update: Space.wgsl`output.value = state.value;`,
      })
      const exit = yield* Effect.exit(Tally.simulate({ total: -1, count: 1, rate: 10, length: "1 second" }))
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("Expected a value between 0 and 4294967295")
    }),
  )
})

// Two points, at x = -1 and 1, placed by a matrix and kept only when every other kind of
// parameter arrives as declared, whole numbers to the last bit.
const Kinds = Space.compute("Kinds", {
  params: Schema.Struct({
    place: Space.Matrix,
    total: Schema.Int.check(Schema.isUint32()),
    seed: Schema.Int.check(Schema.isUint32()),
    low: Schema.Int,
    cell: Schema.Tuple([Schema.Int, Schema.Int]),
    on: Schema.Boolean,
    flags: Schema.Tuple([Schema.Boolean, Schema.Boolean]),
    turn: Schema.Tuple([Schema.Tuple([Schema.Finite, Schema.Finite]), Schema.Tuple([Schema.Finite, Schema.Finite])]),
  }),
  outputs: { position: { size: 3, bounds: { low: [-2, -1, 0], high: [2, 11, 0] } } },
  wgsl: Space.wgsl`
    let p = (params.place * vec4f(f32(input.index) * 2.0 - 1.0, 0.0, 0.0, 1.0)).xyz;
    let agrees = params.on && !params.flags.x && params.flags.y && params.total == 3u && params.seed == 3735928559u && params.low == -2000000001 && params.cell.y == -2 && params.turn[1][0] == 5.0;
    output.position = select(vec3f(0.0, 10.0, 0.0), p, agrees);`,
})

it.effect.skipIf(!spaceReady)("gives a program matrices, whole numbers and booleans as declared", () =>
  Effect.gen(function* () {
    const draw = (on: boolean) =>
      Effect.gen(function* () {
        const run = Kinds.with({
          place: Space.matrix([{ position: [0, 1, 0] }]),
          total: 3,
          // Whole numbers past 2^24 arrive exactly.
          seed: 0xde_ad_be_ef,
          low: -2_000_000_001,
          cell: [4, -2],
          on,
          flags: [false, true],
          turn: [
            [1, 0],
            [5, 1],
          ],
          count: 2,
        })
        const Scene = Space.view({
          name: "Scene",
          view: (h) =>
            h.world
              .camera({ position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } })
              .environment({ background: "black" })
              .children(h.points.geometry({ positions: run.position, diameter: 0.6 }).material({ unlit: true })),
        })
        const film = yield* Film.prepare(
          Film.make({
            video: { width: 96, height: 96, fps: 24 },
            defaultFont: Inter,
            timeline: () =>
              Film.shot(Video.view({ name: "Shot", view: (h) => h.space(Scene(h, {})) }), { length: "1 second" }),
          }),
        )
        const { look } = yield* skiaOver(film.assets)
        return yield* look(yield* film.sceneAt(Film.FrameIndex.make(0)))
      })
    // 24 pixels a unit, y down from the middle: the points at y = 1 sit 24 pixels from the top.
    const shown = yield* draw(true)
    expect(shown.at(24, 24)).toEqual([255, 255, 255])
    expect(shown.at(72, 24)).toEqual([255, 255, 255])
    expect(shown.at(24, 48)).toEqual([0, 0, 0])
    const hidden = yield* draw(false)
    expect(hidden.at(24, 24)).toEqual([0, 0, 0])
  }).pipe(Effect.provide(services)),
)
