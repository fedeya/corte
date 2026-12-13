import { describe, expect, it } from "@effect/vitest"
import { Cause } from "effect"
import { Space } from "corte-video"

// Lofts: loops of points joined section to section. A loft lays out a ring of `points + 1`
// vertices a section, the last a copy of the first where the texture's edges meet, then a closed
// loft's copy of its first ring, then its caps.

type Vec3 = Space.Vec3

const vertex = (array: Float32Array, index: number, size = 3) =>
  Array.from(array.subarray(index * size, index * size + size))
const point = (mesh: Space.Mesh, index: number): Vec3 => {
  const [x = 0, y = 0, z = 0] = vertex(mesh.positions, index)
  return [x, y, z]
}
const normal = (mesh: Space.Mesh, index: number): Vec3 => {
  const [x = 0, y = 0, z = 0] = vertex(mesh.normals, index)
  return [x, y, z]
}
const uv = (mesh: Space.Mesh, index: number) => {
  const [u = 0, v = 0] = vertex(mesh.uvs ?? new Float32Array(), index, 2)
  return [u, v] as const
}
const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const length = (a: Vec3) => Math.hypot(...a)
const degrees = (a: Vec3, b: Vec3) =>
  (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (length(a) * length(b))))) * 180) / Math.PI
const vertices = (mesh: Space.Mesh) => mesh.positions.length / 3
const triangles = (mesh: Space.Mesh) =>
  Array.from({ length: mesh.triangles.length / 3 }, (_, index) => {
    const [a = 0, b = 0, c = 0] = mesh.triangles.subarray(index * 3, index * 3 + 3)
    return [a, b, c] as const
  })
const facing = (mesh: Space.Mesh, [a, b, c]: readonly [number, number, number]) =>
  cross(minus(point(mesh, b), point(mesh, a)), minus(point(mesh, c), point(mesh, a)))

/** Every number finite, and every normal one long. */
const sound = (mesh: Space.Mesh) => {
  for (const array of [mesh.positions, mesh.normals, mesh.uvs ?? new Float32Array()]) {
    expect(array.every(Number.isFinite)).toBe(true)
  }
  for (let index = 0; index < vertices(mesh); index++) {
    expect(Math.abs(length(normal(mesh, index)) - 1)).toBeLessThan(1e-4)
  }
}

/**
 * Every triangle faces the way its corners' normals do: no normal is flipped. A cap's slivers of no
 * size, between points in a line along a side, keep it closed and face no way.
 */
const facesOutward = (mesh: Space.Mesh) => {
  for (const corners of triangles(mesh)) {
    const face = facing(mesh, corners)
    if (length(face) < 1e-12) continue
    for (const corner of corners) expect(dot(face, normal(mesh, corner))).toBeGreaterThan(0)
  }
}

/** The volume the surface encloses, positive when its triangles face out. */
const volume = (mesh: Space.Mesh) =>
  triangles(mesh).reduce((sum, [a, b, c]) => sum + dot(point(mesh, a), cross(point(mesh, b), point(mesh, c))) / 6, 0)

/** Whether the surface has no cracks: welded by position, every edge is two triangles', one each way. */
const watertight = (mesh: Space.Mesh) => {
  const key = (index: number) =>
    point(mesh, index)
      .map((value) => Math.round(value * 1e4))
      .join()
  const edges = new Map<string, number>()
  for (const corners of triangles(mesh)) {
    const keys = corners.map(key)
    keys.forEach((from, corner) => {
      const to = keys[(corner + 1) % 3] ?? ""
      edges.set(`${from}>${to}`, (edges.get(`${from}>${to}`) ?? 0) + 1)
    })
  }
  return [...edges].every(([edge, count]) => {
    const [from, to] = edge.split(">")
    return count === 1 && edges.get(`${to}>${from}`) === 1
  })
}

/** Whether the texture shows the right way round seen from outside: as it does on a plane's front. */
const unmirrored = (mesh: Space.Mesh, only: (corners: readonly [number, number, number]) => boolean = () => true) => {
  const turn = (target: Space.Mesh, [a, b, c]: readonly [number, number, number]) => {
    const [[au, av], [bu, bv], [cu, cv]] = [uv(target, a), uv(target, b), uv(target, c)]
    return (bu - au) * (cv - av) - (bv - av) * (cu - au)
  }
  const card = Space.plane()
  const [first] = triangles(card)
  const reference = Math.sign(first === undefined ? 0 : turn(card, first))
  return triangles(mesh)
    .filter(only)
    .every((corners) => length(facing(mesh, corners)) < 1e-12 || Math.sign(turn(mesh, corners)) === reference)
}

/** A loop of `points` points round the y axis at `height`, `radius` wide, counterclockwise seen from above. */
const circle = (height: number, radius: number, points = 24, start = 0): ReadonlyArray<Vec3> =>
  Array.from({ length: points }, (_, index) => {
    const angle = start - (index / points) * Math.PI * 2
    return [radius * Math.cos(angle), height, radius * Math.sin(angle)]
  })

/** A section that is a square at `squareness` 1 and a circle at 0, its corners' points repeated. */
const squircle = (height: number, width: number, squareness: number): ReadonlyArray<Vec3> =>
  Array.from({ length: 48 }, (_, index) => {
    const angle = (index / 48) * Math.PI * 2
    const [x, z] = [Math.cos(angle), Math.sin(angle)]
    const reach = width * (1 + (1 / Math.max(Math.abs(x), Math.abs(z)) - 1) * squareness)
    return [x * reach, height, z * reach] as const
  }).flatMap((corner, index) => (index % 12 === 6 ? [corner, corner] : [corner]))

/** The ring of vertices of section `at`, its seam's copy included last. */
const ring = (at: number, points: number) => Array.from({ length: points + 1 }, (_, side) => at * (points + 1) + side)

const bottle = Space.loft({
  sections: [
    squircle(0, 0.4, 1),
    squircle(0.9, 0.4, 1),
    squircle(1.15, 0.33, 0.5),
    squircle(1.35, 0.16, 0),
    squircle(1.7, 0.13, 0),
  ],
})

describe("silhouette", () => {
  it("preserves caps, normals and texture seams when thin sections move far from the origin", () => {
    for (const heights of [
      [0, 1],
      [0, 1, 2],
    ]) {
      const make = (offset: number) => Space.loft({ sections: heights.map((y) => circle(y + offset, 0.0005, 12)) })
      const local = make(0)
      for (const offset of [1_000_000, -1_000_000]) {
        const moved = make(offset)
        expect(moved.triangles).toEqual(local.triangles)
        expect(moved.uvs).toEqual(local.uvs)
        expect(moved.normals).toEqual(local.normals)
        expect(vertices(moved)).toBe(vertices(local))
      }
    }
  })

  it("puts each section's points where they are given, and the surface straight between them", () => {
    const radii = [0.5, 0.8, 0.3, 0.6]
    const mesh = Space.loft({ sections: radii.map((radius, index) => circle(index, radius)) })
    sound(mesh)
    expect(watertight(mesh)).toBe(true)
    radii.forEach((radius, index) => {
      for (const at of ring(index, 24)) {
        const [x, y, z] = point(mesh, at)
        expect(Math.hypot(x, z)).toBeCloseTo(radius, 5)
        expect(y).toBeCloseTo(index, 5)
      }
    })
    // Round a straight piece, its normals point out from the axis and lean as its sides do.
    const [cone, tilt] = [Space.loft({ sections: [circle(0, 1), circle(1, 0.5)], caps: false }), Math.atan(0.5)]
    for (let index = 0; index < vertices(cone); index++) {
      const [x, , z] = point(cone, index)
      const leaning: Vec3 = [x * Math.cos(tilt), Math.hypot(x, z) * Math.sin(tilt), z * Math.cos(tilt)]
      expect(degrees(normal(cone, index), leaning)).toBeLessThan(0.5)
    }
  })

  it("turns a square base into a round neck, a section at a time, with sharp corners only where they're square", () => {
    sound(bottle)
    facesOutward(bottle)
    expect(watertight(bottle)).toBe(true)
    // The base reaches its corners, the neck is round.
    const reach = (at: number) =>
      ring(at, 52).map((index) => Math.hypot(point(bottle, index)[0], point(bottle, index)[2]))
    expect(Math.max(...reach(0))).toBeCloseTo(0.4 * Math.SQRT2, 5)
    expect(Math.min(...reach(0))).toBeCloseTo(0.4, 5)
    for (const distance of reach(4)) expect(distance).toBeCloseTo(0.13, 5)
    // A corner's two copies face the two sides it joins at the base; on the neck they differ by no
    // more than its facets do, a 48th of a turn.
    const corners = (at: number) =>
      ring(at, 52).flatMap((index, side, all) => {
        const next = all[side + 1]
        return next !== undefined && length(minus(point(bottle, index), point(bottle, next))) < 1e-9
          ? [[index, next] as const]
          : []
      })
    expect(corners(0)).toHaveLength(4)
    for (const [one, other] of corners(0)) {
      expect(degrees(normal(bottle, one), normal(bottle, other))).toBeGreaterThan(60)
    }
    expect(corners(4)).toHaveLength(4)
    for (const [one, other] of corners(4)) expect(degrees(normal(bottle, one), normal(bottle, other))).toBeLessThan(7.6)
  })

  it("comes to a point at an end, with no cap there", () => {
    const tip = Space.loft({ sections: [circle(0, 0.4), circle(0.6, 0.3), circle(0.8, 0)] })
    sound(tip)
    facesOutward(tip)
    expect(watertight(tip)).toBe(true)
    // Three rings and one cap, at the open end.
    expect(vertices(tip)).toBe(3 * 25 + 24)
    for (const index of ring(2, 24)) expect(normal(tip, index)[1]).toBeGreaterThan(0.5)
  })

  it("keeps an edge sharp all round where a section repeats", () => {
    const cup = Space.loft({ sections: [circle(0, 1), circle(1, 1), circle(1, 1), circle(1.5, 0.5)] })
    sound(cup)
    expect(watertight(cup)).toBe(true)
    const [below, above] = [ring(1, 24), ring(2, 24)]
    below.forEach((index, side) => {
      expect(normal(cup, index)[1]).toBeCloseTo(0, 5)
      expect(degrees(normal(cup, index), normal(cup, above[side] ?? 0))).toBeCloseTo(45, 0)
    })
  })
})

describe("orientation and texture", () => {
  it("faces out and shows its texture the right way round, whichever way its sections run", () => {
    const sections = [circle(0, 0.5), circle(1, 0.7), circle(2, 0.4)]
    const reversed = sections.map((section) => [...section.slice(0, 1), ...section.slice(1).reverse()])
    for (const mesh of [
      Space.loft({ sections }),
      Space.loft({ sections: reversed }),
      Space.loft({ sections: [...sections].reverse() }),
    ]) {
      sound(mesh)
      facesOutward(mesh)
      expect(volume(mesh)).toBeGreaterThan(0)
      expect(unmirrored(mesh)).toBe(true)
    }
    expect(unmirrored(bottle)).toBe(true)
  })

  it("lays its texture round each section by length from its first point, and along by distance", () => {
    const mesh = Space.loft({ sections: [circle(0, 0.5), circle(1, 0.5), circle(3, 0.5)], repeat: [2, 4] })
    const rows = [0, 1, 2].map((at) => ring(at, 24))
    rows.forEach((row, at) => {
      row.forEach((index, side) => expect(uv(mesh, index)[0]).toBeCloseTo((2 * side) / 24, 5))
      // A third of the way along, by distance, then the rest.
      for (const index of row) expect(uv(mesh, index)[1]).toBeCloseTo([0, 4 / 3, 4][at] ?? 0, 5)
    })
    // At the seam, the copies are in the same place and face the same way, at either edge of the
    // texture; no triangle spans the seam's jump.
    for (const row of rows) {
      const [first = 0, last = 0] = [row[0], row.at(-1)]
      expect(point(mesh, first)).toEqual(point(mesh, last))
      expect(normal(mesh, first)).toEqual(normal(mesh, last))
      expect([uv(mesh, first)[0], uv(mesh, last)[0]]).toEqual([0, 2])
    }
    for (const corners of triangles(mesh).filter((corners) => corners.every((corner) => corner < 3 * 25))) {
      const us = corners.map((corner) => uv(mesh, corner)[0])
      expect(Math.max(...us) - Math.min(...us)).toBeLessThan(0.5)
    }
  })

  it("caps each end flat, facing out, the texture once upright seen from outside", () => {
    const mesh = Space.loft({ sections: [circle(0, 0.5), circle(1, 0.5)] })
    const start = 2 * 25
    for (let index = start; index < vertices(mesh); index++) {
      expect(Math.abs(normal(mesh, index)[1])).toBeCloseTo(1, 6)
      const [u, v] = uv(mesh, index)
      expect(u).toBeGreaterThanOrEqual(0)
      expect(u).toBeLessThanOrEqual(1)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
    }
    expect(unmirrored(mesh)).toBe(true)
  })
})

describe("ends", () => {
  it("joins its last section to its first when closed, with no caps, dropping a last that repeats the first", () => {
    const around = (index: number, count: number): ReadonlyArray<Vec3> => {
      const angle = (index / count) * Math.PI * 2
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
      const radius = 0.2 + 0.1 * Math.cos(angle * 3)
      // A circle square to the loop, its first point always outermost.
      return Array.from({ length: 16 }, (_, side) => {
        const turn = (side / 16) * Math.PI * 2
        const out = 1 + radius * Math.cos(turn)
        return [out * cos, radius * Math.sin(turn), out * sin] as const
      })
    }
    const sections = Array.from({ length: 30 }, (_, index) => around(index, 30))
    const loop = Space.loft({ sections, closed: true })
    const repeated = Space.loft({ sections: [...sections, around(30, 30)], closed: true })
    sound(loop)
    facesOutward(loop)
    expect(watertight(loop)).toBe(true)
    expect(loop.doubleSided).toBeUndefined()
    // Thirty rings and the first's copy, no caps.
    expect(vertices(loop)).toBe(31 * 17)
    expect(repeated.positions).toEqual(loop.positions)
    expect(repeated.normals).toEqual(loop.normals)
    // The copy of the first ring sits where it does, faces the same way and ends the texture.
    for (let side = 0; side <= 16; side++) {
      expect(point(loop, 30 * 17 + side)).toEqual(point(loop, side))
      expect(normal(loop, 30 * 17 + side)).toEqual(normal(loop, side))
      expect(uv(loop, 30 * 17 + side)[1]).toBe(1)
    }
  })

  it("leaves its ends open without caps, drawn on both sides", () => {
    const sleeve = Space.loft({ sections: [circle(0, 0.5), circle(1, 0.4)], caps: false })
    expect(sleeve.doubleSided).toBe(true)
    expect(vertices(sleeve)).toBe(2 * 25)
  })
})

describe("revisions", () => {
  const sections = [circle(0, 0.5), circle(1, 0.55), circle(2, 0.7), circle(3, 0.65), circle(4, 0.5)]
  const original = Space.loft({ sections })

  it("moves only the section revised and shades only next to it", () => {
    const broadened = Space.loft({
      sections: sections.map((section, index) =>
        index === 2 ? section.map(([x, y, z]) => [x * 1.3, y, z * 1.3] as const) : section,
      ),
    })
    for (let at = 0; at < 5; at++) {
      const moved = ring(at, 24).some((index) => length(minus(point(original, index), point(broadened, index))) > 0)
      const shaded = ring(at, 24).some((index) => degrees(normal(original, index), normal(broadened, index)) > 1e-3)
      expect(moved).toBe(at === 2)
      expect(shaded).toBe(at >= 1 && at <= 3)
      // The texture still goes once round each section.
      for (const index of ring(at, 24)) expect(uv(broadened, index)[0]).toBeCloseTo(uv(original, index)[0], 5)
    }
    facesOutward(broadened)
    expect(watertight(broadened)).toBe(true)
  })

  it("rolls every section without twisting or flipping the surface", () => {
    const rolled = Space.loft({
      sections: sections.map((section, index) =>
        section.map(([x, y, z]) => [x, y + 0.4 * x * (index / 4), z] as const),
      ),
    })
    sound(rolled)
    facesOutward(rolled)
    expect(watertight(rolled)).toBe(true)
    expect(unmirrored(rolled)).toBe(true)
    // Point i stays point i: it keeps its angle round the axis from section to section.
    for (let at = 0; at < 5; at++) {
      ring(at, 24).forEach((index) => {
        const [x, , z] = point(rolled, index)
        const [ox, , oz] = point(original, index)
        expect(Math.atan2(z, x)).toBeCloseTo(Math.atan2(oz, ox), 6)
      })
    }
  })
})

describe("errors", () => {
  const refused = (sections: ReadonlyArray<ReadonlyArray<Vec3>>, closed = false) => {
    try {
      Space.loft(closed ? { sections, closed } : { sections })
    } catch (error) {
      expect(error).toBeInstanceOf(Cause.IllegalArgumentError)
      return error instanceof Error ? error.message : ""
    }
    throw new Error("Expected the loft to be refused")
  }

  it("says what to change when the sections don't correspond", () => {
    expect(refused([circle(0, 1, 24), circle(1, 1, 20)])).toContain(
      "sections[1] has 20 points and sections[0] has 24. Point i of each section joins point i of the next",
    )
    expect(refused([circle(0, 1), [...circle(1, 1)].reverse()])).toContain(
      "sections[1] faces away from sections[0]: its points run round the other way",
    )
    expect(refused([circle(0, 1)])).toContain("give it at least two")
    expect(refused([circle(0, 1), circle(1, 1).slice(0, 2)])).toContain("sections[1] has 2 points")
  })

  it("accepts quarter turns across the closing seam but rejects bends past them at every scale", () => {
    for (const radius of [0.0005, 0.2, 500]) {
      const section = (angle: number) =>
        circle(0, radius, 12).map(([x, , z]): Vec3 => {
          const out = radius * 5 + x
          return [out * Math.cos(angle), z, out * Math.sin(angle)]
        })
      const sections = [0, 1, 2, 3].map((i) => section((i * Math.PI) / 2))
      const loop = Space.loft({ sections, closed: true })
      sound(loop)
      expect(watertight(loop)).toBe(true)
      expect(refused([section(0), section(Math.PI / 2 + 1e-6)])).toContain("faces away")
    }
  })

  it("takes a twist round the way on, however far, as a section that faces the same way", () => {
    // A square turned half round over four sections, and a blade turned 108° between two.
    const square = (height: number, turn: number): ReadonlyArray<Vec3> =>
      [0, 1, 2, 3].map((corner) => {
        const angle = turn + (corner * Math.PI) / 2
        return [Math.cos(angle), height, Math.sin(angle)]
      })
    for (const sections of [
      [0, 1, 2, 3, 4].map((index) => square(index, (index * Math.PI) / 4)),
      [square(0, 0), square(1, Math.PI * 0.6)],
    ]) {
      const mesh = Space.loft({ sections })
      sound(mesh)
      expect(volume(mesh)).toBeGreaterThan(0)
    }
  })

  it("refuses a section between the ends that is a point, and numbers that aren't", () => {
    expect(refused([circle(0, 0), circle(1, 0)])).toContain("both ends")
    expect(refused([circle(0, 1), circle(1, 0), circle(2, 1)])).toContain("sections[1] comes to a point")
    expect(refused([circle(0, 1), circle(1, 1), circle(2, 1), circle(3, 0)], true)).toContain(
      "would pinch a closed loft",
    )
    expect(refused([circle(0, 1), circle(1, 1), circle(2, 1)].slice(0, 2), true)).toContain("at least three")
    expect(
      refused([
        circle(0, 1),
        [
          [0, 1, 0],
          [Number.NaN, 1, 0],
          [0, 1, 1],
        ],
      ]),
    ).toContain("sections[1][1] is [NaN, 1, 0]: every coordinate must be a finite number")
  })
})

describe("determinism and cost", () => {
  // A palm-like loft that moves: each frame's sections are a function of the frame alone.
  const frame = (at: number) =>
    Space.loft({
      sections: Array.from({ length: 10 }, (_, index) => {
        const roll = 0.3 * Math.sin(at / 7 + index / 3)
        return Array.from({ length: 32 }, (_, side) => {
          const angle = (side / 32) * Math.PI * 2
          const [w, d] = [0.3 + 0.05 * Math.sin(at / 5 + index), 0.15]
          return [w * Math.cos(angle), d * Math.sin(angle) + roll * w * Math.cos(angle), -index * 0.1] as const
        })
      }),
    })

  it("builds the same mesh for a frame alone, in order or out of order", () => {
    const inOrder = Array.from({ length: 12 }, (_, at) => frame(at))
    const backwards = Array.from({ length: 12 }, (_, at) => frame(11 - at)).reverse()
    for (const at of [0, 5, 11]) {
      const alone = frame(at)
      for (const other of [inOrder[at], backwards[at]]) {
        expect(other?.positions).toEqual(alone.positions)
        expect(other?.normals).toEqual(alone.normals)
        expect(other?.uvs).toEqual(alone.uvs)
        expect(other?.triangles).toEqual(alone.triangles)
      }
    }
  })

  it("costs a vertex a point a section, plus a ring's copy of the seam and its caps", () => {
    const mesh = frame(3)
    expect(vertices(mesh)).toBe(10 * 33 + 2 * 32)
    expect(triangles(mesh)).toHaveLength(9 * 32 * 2 + 2 * 30)
    // A car's panel of 73 sections of 56 points.
    const panel = Space.loft({
      sections: Array.from({ length: 73 }, (_, index) => circle(index / 10, 0.5 + 0.2 * Math.sin(index / 9), 56)),
    })
    expect(vertices(panel)).toBe(73 * 57 + 2 * 56)
  })
})
