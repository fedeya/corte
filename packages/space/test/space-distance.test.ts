import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

const h = Space.tags
const at = (field: Space.DistanceField, [x, y, z]: Space.Vec3) => {
  const cell = (v: number, i: 0 | 1 | 2) => Math.round((v - field.low[i]) / field.cellSize)
  const [nx, ny] = field.cells
  return field.values[cell(x, 0) + nx * (cell(y, 1) + ny * cell(z, 2))]
}

const glass = Space.subtract({ mesh: Space.cylinder({ radius: 0.06, height: 0.16 }) }, [
  { mesh: Space.cylinder({ radius: 0.052, height: 0.16 }), position: [0, 0.008, 0] },
])

it.effect("signs a cup's base once even at shared vertices, and keeps the empty cavity outside", () =>
  Effect.gen(function* () {
    const cup = yield* glass
    const field = yield* Space.distanceField(h.mesh(cup).rotation([90, 0, 0]), { cellSize: 0.004 })
    expect(at(field, [0, 0, -0.076])).toBeCloseTo(-0.004, 5)
    expect(at(field, [0.004, 0, -0.076])).toBeCloseTo(-0.004, 5)
    expect(at(field, [0, 0, 0])).toBeCloseTo(0.052, 3)
    expect(at(field, [0.056, 0, 0])).toBeCloseTo(-0.004, 4)
    expect(at(field, [0.064, 0, 0])).toBeCloseTo(0.004, 4)
  }),
)

it.effect("measures to the union's outer surface after group placement and reflection", () =>
  Effect.gen(function* () {
    const parts = h.group
      .position([1, 0, 0])
      .scale([-2, 1, 1])
      .children(h.box.position([-0.25, 0, 0]), h.box.position([0.25, 0, 0]))
    const field = yield* Space.distanceField(parts, { cellSize: 0.1, margin: 0.26 })
    field.values.fill(1)
    expect(field.margin).toBeCloseTo(0.3)
    expect(at(field, [1, 0, 0])).toBeCloseTo(-0.5)
    expect(at(field, [1.5, 0, 0])).toBeCloseTo(-0.5)
    expect(at(field, [2.8, 0, 0])).toBeCloseTo(0.3)
    expect(at(field, [1, 0.8, 0.8])).toBeCloseTo(Math.hypot(0.3, 0.3))
  }),
)

it.effect("rejects missing, open, undersampled or oversized solids during preparation", () =>
  Effect.gen(function* () {
    const bake = (part: Space.Content, cellSize = 0.1) => Effect.flip(Space.distanceField(part, { cellSize }))
    expect(yield* bake(h.group.children())).toMatchObject({ reason: { _tag: "Empty" } })
    expect(yield* bake(h.plane.key("sheet"))).toMatchObject({ _tag: "SolidError", reason: "open" })
    expect(yield* bake(h.box, 0)).toMatchObject({ reason: { _tag: "Spacing" } })
    expect(yield* bake(h.box, 0.00001)).toMatchObject({ reason: { _tag: "Size" } })
    expect(yield* bake(h.box.key("thin").scale([1, 0.01, 1]))).toMatchObject({
      reason: { _tag: "Underresolved", keys: ["thin"], suggestedCellSize: 0.05 },
    })
    // Its keys are the elements' alone, whatever the rows round them are called.
    const thin = h.instances.placements([{ key: "row", scale: [1, 0.01, 1] }]).children(h.box.key("thin"))
    expect(yield* bake(thin)).toMatchObject({ reason: { _tag: "Underresolved", keys: ["thin"] } })
  }),
)

const wall = Space.input.distance("wall")
const cupWall = Space.input.distance("cupWall")
const Probe = Space.simulation("Probe", {
  state: { position: { size: 3, bounds: { low: [-2, -1, -1], high: [2, 1, 1] } } },
  init: Space.wgsl`output.position = vec3f(-1.0, 0.0, 0.0);`,
  update: Space.wgsl`
    let hit = ${wall.sample}(vec3f(0.6 + input.time, 0.0, 0.0));
    let outside = ${wall.sample}(vec3f(20.0, 0.0, 0.0));
    let odd = input.step % 2u == 1u;
    // A small drop overlaps the inside of the base by one millimetre.
    let axis = select(vec3f(0.0, 1.0, 0.0), vec3f(-1.0, 0.0, 0.0), odd);
    let turned = ${cupWall.sample}(axis * -0.070);
    let speed = select(-4.2, 4.2, odd);
    let spin = turned.valid && abs(turned.distance - 0.002) < 0.00001 &&
      distance(turned.normal, axis) < 0.001 &&
      distance(turned.velocity, vec3f(speed, speed, 0.0)) < 0.001;
    let valid = spin && hit.valid && !outside.valid && abs(hit.distance - 0.1) < 0.001 &&
      distance(hit.normal, vec3f(1.0, 0.0, 0.0)) < 0.001 &&
      distance(hit.velocity, vec3f(1.0, 0.0, 0.0)) < 0.001;
    output.position.x = select(-1.0, input.time, valid);`,
})

it.effect.skipIf(!spaceReady)("the GPU reads a moving field in world coordinates, also after a seek", () =>
  Effect.gen(function* () {
    const field = yield* Space.distanceField(h.box, { cellSize: 0.05, margin: 0.2 })
    const cup = yield* Space.distanceField(h.mesh(yield* glass), { cellSize: 0.004 })
    const prepared = yield* Film.prepare(
      Film.make({
        video: { width: 64, height: 64, fps: 24 },
        defaultFont: Inter,
        timeline: () =>
          Effect.gen(function* () {
            const run = yield* Probe.simulate({
              cupWall: { field: cup, placement: (now) => ({ rotation: [0, 0, 90 * (Math.round(now.age * 60) % 2)] }) },
              count: 1,
              rate: 60,
              length: "2 seconds",
              wall: { field, placement: (now) => ({ position: [now.age, 0, 0] }) },
            })
            const Dot = Space.view({
              name: "Dot",
              reads: { time: Video.Time },
              view: (s) =>
                s.world
                  .camera({ position: [0, 0, 10], projection: { kind: "orthographic", height: 4 } })
                  .environment({ background: "black" })
                  .children(
                    s.points
                      .geometry({ positions: Space.sample(run, s.reads.time).position, diameter: 0.5 })
                      .material({ unlit: true }),
                  ),
            })
            yield* Film.shot(Video.view({ name: "Shot", view: (v) => v.space(Dot(v, {})) }), { length: "2 seconds" })
          }),
      }),
    )
    const { look } = yield* skiaOver(prepared.assets)
    const center = (i: number) =>
      prepared.sceneAt(Film.FrameIndex.make(i)).pipe(
        Effect.flatMap(look),
        Effect.map((frame) => {
          const ink = frame.inkColumns()
          return ((ink[0] ?? 0) + (ink.at(-1) ?? 0) + 1) / 2
        }),
      )
    expect(yield* center(24)).toBeCloseTo(48, 0)
    expect(yield* center(6)).toBeCloseTo(36, 0)
    expect(yield* center(24)).toBeCloseTo(48, 0)
    const { layout } = yield* Movie.inspect(prepared, Film.FrameIndex.make(24))
    const probe = layout.flatMap((item) => item.computes ?? [])[0]
    expect(probe?.program).toBe("Probe")
    expect(probe?.simulation?.distanceFields).toMatchObject([
      {
        name: "wall",
        cells: [29, 29, 29],
        bytes: 29 ** 3 * 4,
        margin: 0.2,
        pose: [1, 0, 0, 1, 0, 1, 0, 0, expect.closeTo(0), 0, 1, 0],
      },
      { name: "cupWall", cells: cup.cells, cellSize: 0.004 },
    ])
  }).pipe(Effect.provide(services)),
)

export const types = (field: Space.DistanceField) => {
  const base = { count: 1, rate: 60, length: "2 seconds" } satisfies {
    count: number
    rate: number
    length: "2 seconds"
  }
  const other = { ...base, cupWall: { field } }
  const scaled = () => ({ position: field.low, scale: 2 })
  // @ts-expect-error the distance field is required by its literal name
  void Probe.simulate(other)
  // @ts-expect-error scale belongs to the baked geometry
  void Probe.simulate({ ...other, wall: { field, placement: scaled } })
  const grid: Space.Grid<3, 1> = field
  // @ts-expect-error a grid of arbitrary numbers has no distance contract
  void Probe.simulate({ ...other, wall: { field: grid } })
  const read = Space.declare`fn hit(p: vec3f) -> f32 { return ${wall.sample}(p).distance; }`
  const code = Space.wgsl`let d = ${read}(vec3f(0.0));`
  const measuring = Space.compute("Measure", { outputs: { d: { size: 1 } }, wgsl: code })
  // @ts-expect-error only a simulation update has a pose at the end of a step
  measuring.with({ count: 1, wall: { field } })
  // @ts-expect-error init cannot sample a step of motion
  Space.simulation("Wrong", { state: { d: { size: 1 } }, init: code, update: Space.wgsl`` })
  // @ts-expect-error no distance input between steps
  Space.simulation("Wrong", { state: { d: { size: 1 } }, init: Space.wgsl``, update: Space.wgsl``, between: code })
}
