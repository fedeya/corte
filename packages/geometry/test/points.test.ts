import { expect, it } from "@effect/vitest"
import { Result, Schema } from "effect"
import { Path, Points } from "corte-video"

const ring = Schema.decodeSync(Path.Region)("M-6 -6H6V6H-6Z M-2 -2V2H2V-2Z")
const empty = Schema.decodeSync(Path.Region)("M0 0")

it("lays out points in order and keeps the spacing across disconnected paths", () => {
  expect(Points.grid({ columns: 2, rows: 2, spacing: 5 })).toEqual([
    { id: 0, x: 2.5, y: 2.5 },
    { id: 1, x: 7.5, y: 2.5 },
    { id: 2, x: 2.5, y: 7.5 },
    { id: 3, x: 7.5, y: 7.5 },
  ])
  const path = Schema.decodeSync(Path.Path)("M0 0H5 M20 0H27")
  const xs = Points.along(path, { spacing: 3 }).map((p) => Math.round(p.x))
  expect(xs).toEqual([0, 3, 21, 24])
  expect(() => Points.along(path, { spacing: 0 })).toThrow(/spacing/)
  expect(() => Points.grid({ columns: 5000, rows: 5000, spacing: 1 })).toThrow(/1000000/)
})

it("samples the interior on a shared lattice, leaving holes and empty areas alone", () => {
  const points = Points.inside(ring, { spacing: 4 })
  expect(points.map(({ x, y }) => [x, y])).toEqual([
    [-6, -6],
    [-2, -6],
    [2, -6],
    [-6, -2],
    [-2, -2],
    [2, -2],
    [-6, 2],
    [-2, 2],
    [2, 2],
  ])
  const fine = Points.inside(ring, { spacing: 2 })
  expect(fine).toHaveLength(32)
  expect(fine.some((p) => Math.abs(p.x) < 2 && Math.abs(p.y) < 2)).toBe(false)
  expect(Points.inside(empty, { spacing: 1 })).toEqual([])
  expect(() => Points.inside(ring, { spacing: 0.001 })).toThrow(/1000000/)
})

it("scatters by seed, preserving earlier points when the count grows", () => {
  const sample = (count: number) => Result.getOrThrow(Points.scatter(ring, { count, seed: 12 }))
  expect(sample(1000).slice(0, 100)).toEqual(sample(100))
  expect(sample(100).some((p) => Math.abs(p.x) < 2 && Math.abs(p.y) < 2)).toBe(false)
  expect(Points.scatter(empty, { count: 1, seed: 2 })).toMatchObject({ failure: { placed: 0 } })
})
