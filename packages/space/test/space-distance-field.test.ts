import { describe, expect, it } from "@effect/vitest"
import { Effect, Result, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

// A crate two wide, one high and one deep, standing on the ground at the middle.
const crate = Space.tags.box.geometry({ width: 2, height: 1, depth: 1 }).position([0, 0.5, 0])

const isFloats = Schema.is(Schema.instanceOf(Float32Array))

// The cell of a grid of distances that holds a point, read back as a way out and a distance.
const at = (field: Space.Grid<3, 4>, point: Space.Vec3) => {
  const [cx = 0, cy = 0, cz = 0] = field.cells
  const index = (axis: 0 | 1 | 2, cells: number) => {
    const low = field.low[axis] ?? 0
    const high = field.high[axis] ?? 0
    return Math.min(cells - 1, Math.floor(((point[axis] - low) / (high - low)) * cells))
  }
  const k = ((index(2, cz) * cy + index(1, cy)) * cx + index(0, cx)) * 4
  const values = field.values
  if (!isFloats(values)) throw new Error("measured on the CPU")
  return { way: [values[k] ?? 0, values[k + 1] ?? 0, values[k + 2] ?? 0], distance: values[k + 3] ?? 0 }
}
const near = (actual: ReadonlyArray<number>, expected: ReadonlyArray<number>) => {
  expect(actual).toHaveLength(expected.length)
  expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 5))
}

describe("Space.distanceField", () => {
  it("measures how far each cell is from a solid, below 0 inside, and the way out", () => {
    const field = Result.getOrThrow(
      Space.hittable(crate).pipe(Result.flatMap(Space.distanceField({ cell: 0.25, margin: 0.5 }))),
    )
    expect(field.issue).toBeUndefined()
    // The crate's box and half a unit more on every side, in cells a quarter on a side.
    expect(field.cells).toEqual([12, 8, 8])
    near(field.low, [-1.5, -0.5, -1])
    near(field.high, [1.5, 1.5, 1])
    // An eighth above the crate's top, out is up.
    const above = at(field, [0.125, 1.125, -0.125])
    expect(above.distance).toBeCloseTo(0.125, 5)
    near(above.way, [0, 1, 0])
    // An eighth inside, over its bottom: out is down.
    const inside = at(field, [0.125, 0.125, -0.125])
    expect(inside.distance).toBeCloseTo(-0.125, 5)
    near(inside.way, [0, -1, 0])
    // An eighth left of its side at x = -1, out is toward -x.
    const left = at(field, [-1.125, 0.375, -0.125])
    expect(left.distance).toBeCloseTo(0.125, 5)
    near(left.way, [-1, 0, 0])
  })

  it("measures parts that overlap as one solid, inside where any is", () => {
    // A roof that sinks into the crate: above the crate's top face and inside the roof, a point is
    // inside, though the nearest surface is the crate's top, which faces it from below.
    const roof = Space.tags.box.geometry({ width: 2, height: 0.6, depth: 1 }).position([0, 1.1, 0])
    const parts = Result.getOrThrow(Space.hittable([crate, roof]))
    const field = Result.getOrThrow(Space.distanceField(parts, { cell: 0.05, margin: 0.6 }))
    expect(at(field, [0.025, 1.025, 0.025]).distance).toBeLessThan(0)
    expect(at(field, [0.025, 1.375, 0.025]).distance).toBeCloseTo(-0.025, 5)
    // Outside both, the nearest surface is the roof's top, not the crate's buried under it.
    expect(at(field, [0.025, 1.975, 0.025]).distance).toBeCloseTo(0.575, 5)
  })

  it("puts the inside of a plane under it, on its back", () => {
    const ground = Space.tags.plane.geometry({ width: 8, height: 8 }).rotation([-90, 0, 0])
    const field = Result.getOrThrow(
      Space.hittable(ground).pipe(Result.flatMap(Space.distanceField({ cell: 0.5, margin: 1 }))),
    )
    expect(field.cells).toEqual([20, 4, 20])
    expect(at(field, [0.25, -0.25, 0.25]).distance).toBeCloseTo(-0.25, 5)
    expect(at(field, [0.25, 0.25, 0.25]).distance).toBeCloseTo(0.25, 5)
    // The way out is up from both sides.
    near(at(field, [0.25, -0.25, 0.25]).way, [0, 1, 0])
    near(at(field, [0.25, 0.25, 0.25]).way, [0, 1, 0])
  })

  it("reaches three cells past the parts unless told", () => {
    const field = Result.getOrThrow(Space.hittable(crate).pipe(Result.flatMap(Space.distanceField({ cell: 0.1 }))))
    expect(field.cells).toEqual([26, 16, 16])
    near(field.low, [-1.3, -0.3, -0.8])
  })

  it("says what's wrong with its cells, or parts with nothing to measure from", () => {
    const parts = Result.getOrThrow(Space.hittable(crate))
    const issue = (result: Result.Result<Space.Grid<3, 4>, Space.DistanceFieldError>) =>
      Result.isFailure(result) ? result.failure.message : "measured"
    expect(issue(Space.distanceField(parts, { cell: 0 }))).toBe(
      "Space.distanceField: cell is 0: give the side of a cell, a finite length above 0",
    )
    expect(issue(Space.distanceField(parts, { cell: 0.1, margin: 0.05 }))).toBe(
      "Space.distanceField: margin is 0.05: give at least one cell, 0.1, so a read past the grid is outside the parts",
    )
    expect(issue(Space.distanceField(parts, { cell: 0.001 }))).toBe(
      "Space.distanceField: a cell of 0.001 makes 2006 × 1006 × 1006 cells over the parts, more than 8388608: give a larger cell",
    )
    const nothing = Result.getOrThrow(Space.hittable(Space.tags.group.children()))
    expect(issue(Space.distanceField(nothing, { cell: 0.1 }))).toBe(
      "Space.distanceField: the parts hold no triangles to measure from",
    )
  })
})

// Drops that fall on the crate from above and stay on its top; the ones beside it reach the ground.
const field = Space.input.grid("crate", { dimensions: 3, size: 4 })
const Drops = Space.simulation("Drops", {
  params: Schema.Struct({ seed: Schema.Finite }),
  state: { position: { size: 3, bounds: { low: [-3, 0, -1], high: [3, 4, 1] } }, velocity: { size: 3 } },
  init: Space.wgsl`
    output.position = vec3f(f32(input.index) / f32(input.count - 1u) * 5.0 - 2.5, 3.0, 0.0);
    output.velocity = vec3f(0.0);`,
  update: Space.wgsl`
    var v = state.velocity + vec3f(0.0, -9.8, 0.0) * input.seconds;
    var p = state.position + v * input.seconds;
    let out = ${field.sample}(p);
    if (out.w < 0.0) {
      let n = normalize(out.xyz);
      p -= n * out.w;
      v -= n * min(dot(v, n), 0.0);
    }
    p.y = max(p.y, 0.0);
    output.position = p;
    output.velocity = v;`,
})

it.effect.skipIf(!spaceReady)("lets a simulation keep drops out of the parts it measured", () =>
  Effect.gen(function* () {
    const size = 64
    const measured = Result.getOrThrow(Space.hittable(crate).pipe(Result.flatMap(Space.distanceField({ cell: 0.1 }))))
    const prepared = yield* Film.prepare(
      Film.make({
        video: { width: size, height: size, fps: 24 },
        defaultFont: Inter,
        timeline: () =>
          Effect.gen(function* () {
            const run = yield* Drops.simulate({ seed: 1, crate: measured, count: 11, rate: 120, length: "2 seconds" })
            const Scene = Space.view({
              name: "Scene",
              reads: { time: Video.Time },
              view: (h) =>
                h.world
                  .camera({ position: [0, 2, 10], target: [0, 2, 0], projection: { kind: "orthographic", height: 4 } })
                  .environment({ background: "black" })
                  .children(
                    h.points
                      .geometry({ positions: Space.sample(run, h.reads.time).position, diameter: 0.2 })
                      .material({ unlit: true }),
                  ),
            })
            yield* Film.shot(Video.view({ name: "Shot", view: (h) => h.space(Scene(h, {})) }), { length: "2 seconds" })
          }),
      }),
    )
    // `corte frame` says what the run reads: the grid's cells and box.
    const { layout } = yield* Movie.inspect(prepared, Film.FrameIndex.make(40))
    expect(layout.flatMap((item) => item.computes ?? []).flatMap((run) => run.inputs)).toEqual([
      {
        name: "crate",
        kind: "grid",
        cells: [...measured.cells],
        low: [...measured.low],
        high: [...measured.high],
        at: "centers",
        edge: "clamp",
        from: "array",
      },
    ])
    const { look } = yield* skiaOver(prepared.assets)
    const frame = yield* prepared.sceneAt(Film.FrameIndex.make(40)).pipe(Effect.flatMap(look))
    // The view spans y from 0 to 4, 16 pixels a unit, top down: drops resting on the crate's top
    // (y = 1) sit 48 pixels down, and the ones on the ground (y = 0) at the bottom edge.
    const rows = frame.inkRows()
    expect(rows.some((row) => Math.abs(row - 48) <= 2)).toBe(true)
    expect(rows.some((row) => row >= size - 2)).toBe(true)
    expect(rows.every((row) => row >= 44)).toBe(true)
  }).pipe(Effect.provide(services)),
)
