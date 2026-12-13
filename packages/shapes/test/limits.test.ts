import { expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { Resolution } from "../src/grid.ts"
import { SolidShape } from "../src/solids.ts"

it("counts both edges of a sheet and the seam of a sphere before allocating vertices", () => {
  const sheet = Schema.is(Resolution)
  const solid = Schema.is(SolidShape)
  expect(sheet({ columns: 2047, rows: 1023 })).toBe(true)
  expect(sheet({ columns: 2048, rows: 1023 })).toBe(false)
  expect(solid({ kind: "sphere", segments: 2047, rings: 1023 })).toBe(true)
  expect(solid({ kind: "sphere", segments: 2048, rings: 1023 })).toBe(false)
})

it("includes the default 32 segments when only a ring count is supplied", () => {
  const solid = Schema.is(SolidShape)
  const rings = Math.floor(2 ** 21 / 33) - 1
  expect(solid({ kind: "sphere", rings })).toBe(true)
  expect(solid({ kind: "sphere", rings: rings + 1 })).toBe(false)
})
