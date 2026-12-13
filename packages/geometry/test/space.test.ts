import { expect, it } from "@effect/vitest"
import { expectTypeOf } from "vitest"
import * as DirectSpace from "corte-video/Space"
import { Space } from "corte-video"
import { meshes } from "../../../tests/space-meshes.ts"

it("builds meshes that face outward, with normals one long", () => {
  expect(meshes.cube.triangles.length / 3).toBe(12)
  expect(meshes.cube.positions.length / 3).toBe(24)
  // An arrow of 7 corners: 5 triangles a cap, two a side.
  expect(meshes.arrow.triangles.length / 3).toBe(2 * 5 + 2 * 7)
  for (const mesh of Object.values(meshes)) {
    expect(mesh.triangles.length).toBeGreaterThan(0)
    for (let index = 0; index < mesh.normals.length; index += 3) {
      const length = Math.hypot(mesh.normals[index] ?? 0, mesh.normals[index + 1] ?? 0, mesh.normals[index + 2] ?? 0)
      expect(Math.abs(length - 1)).toBeLessThan(1e-4)
    }
  }
  // Every face of a sphere around its center faces away from it.
  const { positions, triangles } = meshes.ball
  for (let index = 0; index < triangles.length; index += 3) {
    const corner = (which: number) =>
      [0, 1, 2].map((axis) => positions[(triangles[index + which] ?? 0) * 3 + axis] ?? 0)
    const [a = [], b = [], c = []] = [corner(0), corner(1), corner(2)]
    const [ux, uy, uz] = [0, 1, 2].map((axis) => (b[axis] ?? 0) - (a[axis] ?? 0))
    const [vx, vy, vz] = [0, 1, 2].map((axis) => (c[axis] ?? 0) - (a[axis] ?? 0))
    const normal = [
      (uy ?? 0) * (vz ?? 0) - (uz ?? 0) * (vy ?? 0),
      (uz ?? 0) * (vx ?? 0) - (ux ?? 0) * (vz ?? 0),
      (ux ?? 0) * (vy ?? 0) - (uy ?? 0) * (vx ?? 0),
    ]
    const center = [0, 1, 2].map((axis) => ((a[axis] ?? 0) + (b[axis] ?? 0) + (c[axis] ?? 0)) / 3)
    const outward = normal.reduce((sum, value, axis) => sum + value * (center[axis] ?? 0), 0)
    if (Math.hypot(...normal) > 1e-9) expect(outward).toBeGreaterThan(0)
  }
})

/** The area of a mesh's triangles that face +z, its front cap when it's extruded. */
const frontArea = (mesh: Space.Mesh) => {
  let total = 0
  for (let triangle = 0; triangle < mesh.triangles.length; triangle += 3) {
    const [a = 0, b = 0, c = 0] = [0, 1, 2].map((corner) => mesh.triangles[triangle + corner] ?? 0)
    if ((mesh.normals[a * 3 + 2] ?? 0) < 0.99) continue
    const point = (index: number) => [mesh.positions[index * 3] ?? 0, mesh.positions[index * 3 + 1] ?? 0] as const
    const [[ax, ay], [bx, by], [cx, cy]] = [point(a), point(b), point(c)]
    total += Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2
  }
  return total
}

it("fills an extruded shape's face whole, a corner given twice or a spiral of hundreds of points", () => {
  const square = Space.extrude({
    shape: [
      [0, 0],
      [1, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  })
  expect(frontArea(square)).toBeCloseTo(1, 6)
  // A band wound round itself: out along one spiral, back along a wider one.
  const turns = (offset: number) =>
    Array.from(
      { length: 300 },
      (_, i) => [Math.cos(i / 40) * (offset + i / 40), Math.sin(i / 40) * (offset + i / 40)] as const,
    )
  const shape = [...turns(1), ...turns(1.5).reverse()]
  const area = Math.abs(
    shape.reduce((sum, [x, y], index) => {
      const [nx = x, ny = y] = shape[(index + 1) % shape.length] ?? []
      return sum + x * ny - nx * y
    }, 0) / 2,
  )
  // Positions are 32-bit floats, good to about four places here.
  expect(frontArea(Space.extrude({ shape }))).toBeCloseTo(area, 4)
})

it("constructs a plane through the same factory at both entry points", () => {
  expectTypeOf<typeof DirectSpace>().not.toHaveProperty("Plane")
  expectTypeOf<ReturnType<typeof Space.plane>>().toExtend<DirectSpace.Plane>()
  expect(DirectSpace.plane).toBe(Space.plane)
  expect(Space.plane().grid).toEqual({ columns: 1, rows: 1 })
})
