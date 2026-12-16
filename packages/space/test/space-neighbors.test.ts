import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services, skiaOver } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"

// Keep the CPU reference independent of the spatial index. Integer coordinates
// and an exactly representable cutoff make the boundary cases unambiguous.
const reference = (points: ReadonlyArray<readonly [number, number, number]>, radius: number) =>
  points.flatMap(([x, y, z], i) => {
    let n = 0,
      distance = 0,
      offsets = 0
    const neighbors: Array<{ x: number; y: number; z: number; j: number }> = []
    points.forEach(([a, b, c], j) => {
      const d = (x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2
      if (i === j || d > radius ** 2) return
      n++
      neighbors.push({ x: Math.floor(a / 4), y: Math.floor(b / 4), z: Math.floor(c / 4), j })
      distance += d
      offsets += a - x + 3 * (b - y) + 7 * (c - z)
    })
    // Cells are four units wide for this radius. Hash the visit sequence,
    // including the order of coincident rows, independently of the GPU hash.
    const ids = neighbors
      .sort((a, b) => a.z - b.z || a.y - b.y || a.x - b.x || a.j - b.j)
      .reduce((sum, { j }) => (sum * 31 + j) % 65_521, 0)
    return [n, ids, distance, offsets]
  })

const near = Space.input.neighbors("near", { radius: 3 })
const expected = Space.input.list("expected", { size: 4 })
const stats = Space.declare`fn statistics() -> vec4f {
  var total = vec4f(0.0);
  ${near.forEach(
    ({ index, offset, distanceSquared }) => Space.wgsl`
    total.y = f32((u32(total.y) * 31u + ${index}) % 65521u);
    total += vec4f(1.0, 0.0, ${distanceSquared}, dot(${offset}, vec3f(1.0,3.0,7.0)));`,
  )}
  return total;
}`
const Check = Space.compute("Check", {
  outputs: { error: { size: 1, bounds: { low: [0], high: [0] } } },
  wgsl: Space.wgsl`output.error = select(0.0, 1.0, any(${stats}() != ${expected.load}(input.index)));`,
})
const Move = Space.compute("Move", {
  attributes: { point: { size: 3 } },
  outputs: { position: { size: 3 } },
  wgsl: Space.wgsl`output.position = attributes.point * 2.0;`,
})
const count = (radius: number) => {
  const points = Space.input.neighbors("points", { radius })
  return Space.compute("Count", {
    outputs: { n: { size: 1 } },
    wgsl: Space.wgsl`
      var n = 0.0;
      ${points.forEach(() => Space.wgsl`n += 1.0;`)}
      output.n = n;`,
  })
}
const Count = count(3)
const Wide = count(6)
const probe = Space.simulation("Probe", {
  attributes: { start: { size: 3 } },
  state: { position: { size: 3, bounds: { low: [0, 0, 0], high: [0, 0, 0] } } },
  init: Space.wgsl`output.position = vec3f(0.0);`,
  update: ({ attributes }) => {
    const error = Check.with({ near: attributes.start }).error
    const a = Count.with({ points: attributes.start }).n
    const moved = Move.with({ point: attributes.start }).position
    const b = Wide.with({ points: moved }).n
    return { position: Space.wgsl`vec3f(${error}, ${a} - ${b}, 0.0)` }
  },
})

const film = (points: ReadonlyArray<readonly [number, number, number]>) =>
  draw(
    probe.simulate({
      start: points.flat(),
      expected: Space.list(reference(points, 3), { size: 4 }),
      rate: 8,
      length: "1 second",
    }),
  )

const draw = (recording: Effect.Effect<Space.Simulation<{ position: 3 }>>) =>
  Film.make({
    video: { width: 32, height: 32, fps: 24 },
    defaultFont: Inter,
    timeline: () =>
      Effect.gen(function* () {
        const run = yield* recording
        const Dots = Space.view({
          name: "Dots",
          reads: { time: Video.Time },
          view: (h) =>
            h.world
              .camera({ position: [0, 0, 10], projection: { kind: "orthographic", height: 4 } })
              .environment({ background: "black" })
              .children(
                h.points
                  .geometry({ positions: Space.sample(run, h.reads.time).position, diameter: 0.5 })
                  .material({ unlit: true }),
              ),
        })
        yield* Film.shot(Video.view({ name: "Shot", view: (h) => h.space(Dots(h, {})) }), { length: "1 second" })
      }),
  })

it.effect("indexes each version once and shows the positions and radius in inspection", () =>
  Effect.gen(function* () {
    const prepared = yield* Film.prepare(
      film([
        [0, 0, 0],
        [1, 0, 0],
      ]),
    )
    const { layout } = yield* Movie.inspect(prepared, Film.FrameIndex.make(12))
    const graph = layout.flatMap((item) => item.computes ?? [])[0]?.simulation?.graph
    expect(graph?.calls.map((call) => call.program)).toEqual([
      "Clear cells",
      "Index positions",
      "Check",
      "Count",
      "Move",
      "Clear cells",
      "Index positions",
      "Count",
    ])
    expect(graph?.calls[2]?.neighbors).toEqual([
      { name: "near", column: "start", radius: 3, source: "attributes", indexPass: 1 },
    ])
    expect(graph?.calls[3]?.dependencies).toEqual([1])
    expect(graph?.calls[7]?.neighbors).toEqual([
      { name: "points", column: "position", radius: 6, source: 4, indexPass: 6 },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("matches brute force across workgroups, hash collisions, ties and negative cells", () =>
  Effect.gen(function* () {
    const cloud = Array.from(
      { length: 263 },
      (_, i) => [(i % 17) - 8, ((i * 13) % 19) - 9, ((i * 23) % 11) - 5] as const,
    )
    for (const points of [
      [[0, 0, 0]],
      [
        [0, 0, 0],
        [-3, 0, 0],
        [0, 3, 0],
        [0, 0, 4],
        [0, 0, 0],
        [-4, 0, 0],
      ],
      cloud,
      Array.from({ length: 257 }, () => [0, 0, 0] as const),
    ] as const) {
      const prepared = yield* Film.prepare(film(points))
      const { look } = yield* skiaOver(prepared.assets)
      for (const i of [15, 3, 8, 15]) {
        const frame = yield* prepared.sceneAt(Film.FrameIndex.make(i)).pipe(Effect.flatMap(look))
        expect(frame.inkColumns().length).toBeGreaterThan(0)
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("rebuilds after motion and scopes nested loops, break and continue to each row", () =>
  Effect.gen(function* () {
    const wide = Space.input.neighbors("wide", { radius: 6 })
    const Pair = Space.compute("Pair", {
      outputs: { n: { size: 1 } },
      wgsl: Space.wgsl`
        ${near.forEach(
          ({ index: i }) => Space.wgsl`
          ${wide.forEach(
            ({ index: j }) => Space.wgsl`
            if (${i} != ${j}) { continue; }
            output.n += 1.0;
            break;`,
          )}
          break;`,
        )}`,
    })
    const Cross = Space.simulation("Cross", {
      state: { position: { size: 3, bounds: { low: [0, 0, 0], high: [0, 0, 0] } }, point: { size: 3 } },
      init: Space.wgsl`output.point = vec3f(5.0 * f32(input.index),0.0,0.0);`,
      update: ({ state, step }) => {
        const pairs = Pair.with({ near: state.point, wide: state.point }).n
        return {
          point: Space.wgsl`vec3f(select(5.0, 1.0, ${step} % 2u == 1u) * f32(input.index),0.0,0.0)`,
          position: Space.wgsl`vec3f(${pairs} - f32(1u - ${step} % 2u))`,
        }
      },
    })
    const prepared = yield* Film.prepare(draw(Cross.simulate({ count: 3, rate: 8, length: "1 second" })))
    const { look } = yield* skiaOver(prepared.assets)
    for (const i of [21, 3, 9, 22]) {
      const frame = yield* prepared.sceneAt(Film.FrameIndex.make(i)).pipe(Effect.flatMap(look))
      expect(frame.inkColumns().length).toBeGreaterThan(0)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("finds the other particle of each isolated pair among 100,000 rows", () =>
  Effect.gen(function* () {
    const Pairs = Space.simulation("Pairs", {
      state: { position: { size: 3, bounds: { low: [0, 0, 0], high: [0, 0, 0] } }, point: { size: 3 } },
      init: Space.wgsl`
        let pair = input.index / 2u;
        output.point = vec3f(f32(pair % 100u), f32(pair / 100u), 0.0) * 10.0
          + vec3f(f32(input.index % 2u), 0.0, 0.0);`,
      update: ({ state }) => {
        const { n } = Count.with({ points: state.point })
        return { point: state.point, position: Space.wgsl`vec3f(${n} - 1.0)` }
      },
    })
    const prepared = yield* Film.prepare(draw(Pairs.simulate({ count: 100_000, rate: 2, length: "1 second" })))
    const { look } = yield* skiaOver(prepared.assets)
    const frame = yield* prepared.sceneAt(Film.FrameIndex.make(12)).pipe(Effect.flatMap(look))
    expect(frame.inkColumns().length).toBeGreaterThan(0)
  }).pipe(Effect.provide(services)),
)

it("rejects invalid radii when building the step", () => {
  for (const r of [-1, 0, Number.NaN, Infinity, 1e-40, 1e30]) {
    expect(() =>
      Space.simulation("Invalid", {
        state: { position: { size: 3 }, n: { size: 1 } },
        init: Space.wgsl``,
        update: ({ state }) => ({ position: state.position, n: count(r).with({ points: state.position }).n }),
      }),
    ).toThrow(/positive radius/)
  }
})

const typeChecks = (name: string) => {
  near.forEach(({ index }) => {
    // @ts-expect-error a module-scope function must take the row as an argument
    void Space.declare`fn escaped() -> u32 { return ${index}; }`
    return Space.wgsl``
  })
  const dynamic = Space.input.neighbors(name, { radius: 1 })
  const duplicate = Space.input.list("near", { size: 3 })
  const Dynamic = Space.compute("Dynamic", { outputs: { n: { size: 1 } }, wgsl: dynamic.forEach(() => Space.wgsl``) })
  const Clash = Space.compute("Clash", {
    outputs: { n: { size: 1 } },
    wgsl: near.forEach(({ index }) => Space.wgsl`output.n += ${duplicate.load}(${index}).x;`),
  })
  // @ts-expect-error a frame run cannot supply neighbors
  Count.with({ points: [0, 0, 0], count: 1 })
  Space.simulation("Bindings", {
    state: { position: { size: 3 }, n: { size: 1 } },
    init: Space.wgsl``,
    update: ({ state, count }) => {
      // @ts-expect-error search positions have three components
      Count.with({ points: state.n })
      // @ts-expect-error the positions must be supplied inside the step
      Count.with({ count })
      // @ts-expect-error computed names cannot guarantee the binding
      Dynamic.with({ misspelled: state.position })
      // @ts-expect-error a list and neighborhood cannot share a name
      Clash.with({ near: state.position })
      return state
    },
  })
  // @ts-expect-error expected is still required from the body
  void probe.simulate({ start: [0, 0, 0], length: "1 second", rate: 1 })
}
void typeChecks
