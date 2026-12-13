import { expect, it } from "@effect/vitest"
import { Animation, Space, Video } from "corte-video"
import { Duration, Schema } from "effect"

const now = (age: number, fps = 60) => Video.makeNow({ age, fps, length: "20000 seconds" })
const burst = (age: number, count = 1) =>
  Animation.emit(now(age), { at: "0 seconds", count, lifetime: "15000 seconds" })
const launch = { seed: 42, from: [0, 0, 0], velocity: [0, 5, 0], acceleration: [0, -10, 0] } as const
const floor = { point: [0, 0, 0], normal: [0, 2, 0] } as const

it("samples a moving emitter at birth and applies gravity in group axes", () => {
  const spray = Space.particles({
    ...launch,
    from: [1, 0, 0],
    velocity: [2, 0, 0],
    placement: ({ born }) => ({ position: [born.age, 0, 0], rotation: [0, 90 * born.age, 0] }),
  })
  const drops = spray(Animation.emit(now(2), { during: {}, perSecond: 1, lifetime: "3 seconds" }))
  expect(drops.map((p) => p.id)).toEqual([0, 1, 2])
  expect(drops[0]).toMatchObject({ position: [5, -20, 0], velocity: [2, -20, 0] })
  expect(drops[1]?.position[0]).toBeCloseTo(1)
  expect(drops[1]?.position[2]).toBeCloseTo(-3)
  expect(drops[1]?.velocity[1]).toBe(-10)
  expect(drops.every(Schema.is(Space.Particle))).toBe(true)
})

it("preserves random draws across shuffled samples, reordered births and a frame rate change", () => {
  const dust = Space.particles({
    ...launch,
    from: { box: [2, 4, 0] },
    velocity: [0, 3, 0],
    spread: 30,
    acceleration: [0, 0, 0],
  })
  const sample = (age: number, fps = 60) =>
    Animation.emit(now(age, fps), { during: {}, perSecond: 140, lifetime: "2 seconds" })
  const isolated = dust(sample(1.25))
  for (const t of [1.75, 0.5, 0, 0.75, 1]) dust(sample(t))
  expect(dust(sample(1.25))).toEqual(isolated)
  expect([...dust([...sample(1.25)].reverse())].reverse()).toEqual(isolated)
  expect(dust(sample(1.25, 24)).map((p) => p.position)).toEqual(isolated.map((p) => p.position))
  for (const {
    position: [x, y, z],
    velocity: v,
  } of dust(burst(0, 40))) {
    expect(Math.abs(x)).toBeLessThanOrEqual(1)
    expect(Math.abs(y)).toBeLessThanOrEqual(2)
    expect(z).toBeCloseTo(0)
    expect(Math.hypot(...v)).toBeCloseTo(3)
    expect(v[1]).toBeGreaterThanOrEqual(3 * Math.cos(Math.PI / 6))
  }
})

it("weights triangles by area, ignores degenerate faces and supplies local normals", () => {
  const surface: Space.Mesh = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 5, 0, 0, 2, 1, 0]),
    normals: new Float32Array(18),
    triangles: new Uint32Array([0, 0, 0, 0, 1, 2, 3, 5, 4]),
  }
  const emit = Space.particles({ seed: 1, from: { surface }, velocity: ({ normal }) => normal ?? [0, 0, 0] })
  const samples = emit(burst(0, 4000))
  const small = samples.filter((p) => p.position[0] < 2)
  expect(small.length).toBeGreaterThan(900)
  expect(small.length).toBeLessThan(1100)
  expect(small.every((p) => p.position[0] + p.position[1] <= 1 && p.velocity[2] === 1)).toBe(true)
  expect(samples.filter((p) => p.velocity[2] === -1)).toHaveLength(4000 - small.length)
  expect(emit(burst(0, 4))).toEqual(samples.slice(0, 4))
})

it("kills or pins at first contact, handles zero gravity and drops born behind a tilted plane", () => {
  const kill = Space.particles({ ...launch, collision: { ...floor, response: "kill" } })
  expect(kill(burst(0))).toHaveLength(1)
  expect(kill(burst(0.99))).toHaveLength(1)
  expect(kill(burst(1))).toHaveLength(0)
  const stop = Space.particles({
    seed: 1,
    from: [1, 0, 0],
    velocity: [-2, 1, 0],
    collision: { ...floor, normal: [1, 1, 0], response: "stop" },
  })
  expect(stop(burst(3))[0]).toMatchObject({ position: [-1, 1, 0], velocity: [0, 0, 0] })
  expect(Space.particles(burst(1), { ...launch, from: [0, -1, 0], collision: { ...floor, response: "stop" } })).toEqual(
    [],
  )
})

it("finds repeated plane bounces directly, retaining tangential velocity after settling", () => {
  const sample = (t: number, restitution: number) =>
    Space.particles(burst(t), {
      ...launch,
      velocity: [2, 5, 0],
      collision: { ...floor, response: "bounce", restitution },
    })[0]
  expect(sample(1, 0.5)?.velocity).toEqual([2, 2.5, 0])
  expect(sample(1.25, 0.5)?.position).toEqual([2.5, 0.3125, 0])
  expect(sample(1.2, 0.2)?.velocity[1]).toBeCloseTo(0.2)
  expect(sample(1.5, 0.5)?.velocity).toEqual([2, 1.25, 0])
  expect(sample(3, 0.5)).toMatchObject({ position: [6, 0, 0], velocity: [2, 0, 0] })
  expect(sample(2, 0)?.position).toEqual([4, 0, 0])
  expect(sample(10_000.5, 1)?.position).toEqual([20_001, 1.25, 0])
})

it("converts exposure to group displacement without changing the center", () => {
  const p = { position: [1, 2, 3], velocity: [0, 10, -1] } as const
  expect(Space.streak(p, Duration.millis(20))).toEqual({ position: p.position, spriteTravel: [0, 0.2, -0.02] })
  expect([p].map(Space.streak("20 millis"))).toEqual([Space.streak(p, "0.02 seconds")])
})

it("rejects bad parameters before sampling a frame", () => {
  expect(() => Space.particles({ ...launch, spread: 181 })).toThrow(/spread/)
  expect(() => Space.particles({ ...launch, from: { box: [1, -1, 1] } })).toThrow(/box/)
  expect(() =>
    Space.particles({ ...launch, from: { surface: { ...Space.box(), triangles: new Uint32Array(3) } } }),
  ).toThrow(/area/)
  expect(() => Space.particles({ ...launch, collision: { ...floor, normal: [0, 0, 0], response: "kill" } })).toThrow(
    /normal/,
  )
  expect(() => Space.particles({ ...launch, collision: { ...floor, response: "bounce", restitution: 1.1 } })).toThrow(
    /restitution/,
  )
  expect(() => Space.streak("-1 second")).toThrow()
})

export const contracts = () => {
  // @ts-expect-error A local launch cannot aim at a target in an unknown enclosing world.
  Space.particles({ ...launch, placement: () => ({ target: [0, 0, 1] }) })
  // @ts-expect-error Restitution applies only to a bounce.
  Space.particles({ ...launch, collision: { ...floor, response: "stop", restitution: 1 } })
  // @ts-expect-error Choose one source.
  Space.particles({ ...launch, from: { box: [1, 2, 3], surface: Space.box() } })
}
