import { describe, expect, it } from "@effect/vitest"
import { Schema } from "effect"
import { Curve, measure, ringsOf } from "../src/spline.ts"

// A frame's scene is decoded again on each shutter sample, as its pixel source binds it, and on
// every thread: each time the same curve arrives as a new object. Measuring is the costly part of
// a tube or a sweep, so a decoded copy must find what its original measured.

const decode = Schema.decodeUnknownSync(Curve)
const helix = (shift = 0) => ({
  points: Array.from({ length: 200 }, (_, i) => [Math.cos(i / 4) + (i === 100 ? shift : 0), i / 200, Math.sin(i / 4)]),
  closed: false,
})

describe("a curve's measurement", () => {
  it("is found again for a copy decoded from the same points", () => {
    const original = decode(helix())
    const copy = decode(structuredClone(helix()))
    expect(copy).not.toBe(original)
    expect(measure(copy)).toBe(measure(original))
  })

  it("keeps the rings a sweep makes with it, which a solid's vertex bound counts at each decode", () => {
    const original = decode(helix())
    const copy = decode(structuredClone(helix()))
    expect(ringsOf(copy)).toBe(ringsOf(original))
    expect(ringsOf(decode(helix(0.25)))).not.toBe(ringsOf(original))
  })

  it("is made again for a curve that differs in one point, its ends or its top", () => {
    const original = measure(decode(helix()))
    const moved = measure(decode(helix(0.25)))
    const closed = measure(decode({ ...helix(), closed: true }))
    const level = measure(decode({ ...helix(), level: true }))
    const up = measure(decode({ ...helix(), up: [1, 0, 0] }))
    for (const other of [moved, closed, level, up]) expect(other).not.toBe(original)
    expect(moved.length).not.toBe(original.length)
    expect(closed.closed).toBe(true)
  })
})
