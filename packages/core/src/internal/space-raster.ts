import type * as Pixels from "../pixels.ts"
import type { Camera, Exposures, Group, Mesh, Texture, Thing, World } from "../space.ts"

// The rasterizer behind Space. A world's things are placed, nested groups and all, and drawn
// nearest first into a depth buffer of samples, each sample lit as it's drawn: sunlight, which a
// shadow map drawn from the light can block, and light from the sky and the ground. Then the
// samples are darkened where things crowd each other, fogged with distance, averaged down to
// pixels, and blurred where they're out of focus. Several exposures of a moving world averaged
// make motion blur. Scalar math on typed arrays, in TypeScript: the same frame draws the same
// everywhere, and no GPU is needed.

type Vec = readonly [number, number, number]

const subtract = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: Vec): Vec => {
  const length = Math.hypot(a[0], a[1], a[2])
  return length === 0 ? [0, 0, 0] : [a[0] / length, a[1] / length, a[2] / length]
}

/** A color as three numbers from 0 to 1. */
export const channels = (color: string): Vec => [
  Number.parseInt(color.slice(1, 3), 16) / 255,
  Number.parseInt(color.slice(3, 5), 16) / 255,
  Number.parseInt(color.slice(5, 7), 16) / 255,
]

// The camera's view: where it is, which way is right, up and forward, and how it projects.

export interface View {
  readonly eye: Vec
  readonly right: Vec
  readonly up: Vec
  readonly forward: Vec
  readonly perspective: boolean
  /** Pixels a world unit (orthographic), or the focal length in pixels (perspective), per pixel of height. */
  readonly scale: number
}

export const viewOf = (camera: Camera): View => {
  const eye = camera.position
  const forward = unit(subtract(camera.target ?? [0, 0, 0], eye))
  const wanted = camera.up ?? [0, 1, 0]
  // Looking straight along `up` leaves no right: take another up.
  const across = cross(forward, wanted)
  const right = unit(Math.hypot(...across) < 1e-9 ? cross(forward, [0, 0, -1]) : across)
  const up = cross(right, forward)
  return camera.projection.kind === "orthographic"
    ? { eye, right, up, forward, perspective: false, scale: 1 / camera.projection.height }
    : { eye, right, up, forward, perspective: true, scale: 0.5 / Math.tan((camera.projection.fov * Math.PI / 180) / 2) }
}

// Placements: a 3 by 4 matrix, row by row, that scales, turns around x, then y, then z, and moves.

export type Affine = ReadonlyArray<number>

const identity: Affine = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]

interface Placed {
  readonly position?: Vec
  readonly rotation?: Vec
  readonly scale?: number | Vec
}

export const affine = ({ position, rotation, scale }: Placed): Affine => {
  const [sx, sy, sz] = typeof scale === "number" ? [scale, scale, scale] : scale ?? [1, 1, 1]
  const [rx, ry, rz] = rotation === undefined ? [0, 0, 0] : [rotation[0], rotation[1], rotation[2]].map((degrees) => degrees * Math.PI / 180)
  const [cx, snx] = [Math.cos(rx ?? 0), Math.sin(rx ?? 0)]
  const [cy, sny] = [Math.cos(ry ?? 0), Math.sin(ry ?? 0)]
  const [cz, snz] = [Math.cos(rz ?? 0), Math.sin(rz ?? 0)]
  const [px, py, pz] = position ?? [0, 0, 0]
  // Rz · Ry · Rx, row by row, each column times its scale.
  return [
    cz * cy * sx, (cz * sny * snx - snz * cx) * sy, (cz * sny * cx + snz * snx) * sz, px,
    snz * cy * sx, (snz * sny * snx + cz * cx) * sy, (snz * sny * cx - cz * snx) * sz, py,
    -sny * sx, cy * snx * sy, cy * cx * sz, pz,
  ]
}

/** `a` after `b`: a point placed by `b`, then by `a`. */
const compose = (a: Affine, b: Affine): Affine => {
  const out: Array<number> = []
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 4; column++) {
      let sum = column === 3 ? a[row * 4 + 3] ?? 0 : 0
      for (let k = 0; k < 3; k++) sum += (a[row * 4 + k] ?? 0) * (b[k * 4 + column] ?? 0)
      out.push(sum)
    }
  }
  return out
}

/**
 * How a placement turns normals: the cofactors of its matrix, which keep them square to a
 * squashed surface, and whether it mirrors, which turns triangles the other way round.
 */
export const normalsOf = (matrix: Affine) => {
  const m = (index: number) => matrix[index] ?? 0
  const [a, b, c, d, e, f, g, h, i] = [m(0), m(1), m(2), m(4), m(5), m(6), m(8), m(9), m(10)]
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  const sign = determinant < 0 ? -1 : 1
  return {
    normal: [e * i - f * h, -(d * i - f * g), d * h - e * g, -(b * i - c * h), a * i - c * g, -(a * h - b * g), b * f - c * e, -(a * f - c * d), a * e - b * d]
      .map((value) => value * sign),
    mirrored: determinant < 0,
  }
}

/** One mesh placed in the world, with what it's drawn in. */
interface Item {
  readonly mesh: Mesh
  readonly matrix: Affine
  /** Turns normals: the cofactors of the matrix, which keep them square to a squashed surface. */
  readonly normal: ReadonlyArray<number>
  /** Placed as in a mirror, which turns its triangles the other way round. */
  readonly mirrored: boolean
  readonly tint: Vec
  readonly texture: Texture | undefined
  readonly shadow: boolean
}

const flatten = (
  things: ReadonlyArray<Thing | Group>,
  parent: Affine,
  meshes: Readonly<Record<string, Mesh>>,
  textures: Readonly<Record<string, Texture>>,
  out: Array<Item>,
) => {
  for (const thing of things) {
    const matrix = compose(parent, affine(thing))
    if ("things" in thing) {
      flatten(thing.things, matrix, meshes, textures, out)
      continue
    }
    const mesh = meshes[thing.mesh]
    if (mesh === undefined) throw new Error(`No mesh is named "${thing.mesh}"; there are ${Object.keys(meshes).join(", ")}`)
    const texture = thing.texture === undefined ? undefined : textures[thing.texture]
    if (thing.texture !== undefined && texture === undefined) {
      const names = Object.keys(textures)
      throw new Error(`No texture is named "${thing.texture}"; ${names.length === 0 ? "the source has none" : `there are ${names.join(", ")}`}`)
    }
    if (texture !== undefined && mesh.uvs === undefined) throw new Error(`The mesh "${thing.mesh}" has no texture coordinates to paint "${thing.texture}" by`)
    out.push({
      mesh,
      matrix,
      ...normalsOf(matrix),
      tint: channels(thing.color),
      texture,
      shadow: thing.shadow !== false,
    })
  }
}

// Scratch memory a source reuses frame after frame, grown when a frame needs more.

export interface Scratch {
  readonly floats: Map<string, Float32Array>
  readonly signed: Map<string, Int8Array>
}

export const scratch = (): Scratch => ({ floats: new Map(), signed: new Map() })

const floats = (memory: Scratch, key: string, length: number) => {
  const held = memory.floats.get(key)
  if (held !== undefined && held.length >= length) return held
  const made = new Float32Array(length)
  memory.floats.set(key, made)
  return made
}

const signed = (memory: Scratch, key: string, length: number) => {
  const held = memory.signed.get(key)
  if (held !== undefined && held.length >= length) return held
  const made = new Int8Array(length)
  memory.signed.set(key, made)
  return made
}

/** A number from 0 to 1 for a pixel, the same every time: noise that turns sampling patterns. */
const hash = (x: number, y: number, salt = 0) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(salt, 2147483647)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** Points spread evenly over a disc of radius 1, along a golden-angle spiral. */
const spiral = (count: number) => {
  const xs = new Float64Array(count)
  const ys = new Float64Array(count)
  const distances = new Float64Array(count)
  for (let index = 0; index < count; index++) {
    const radius = Math.sqrt((index + 0.5) / count)
    const angle = index * 2.399963229728653
    xs[index] = radius * Math.cos(angle)
    ys[index] = radius * Math.sin(angle)
    distances[index] = radius
  }
  return { xs, ys, distances, count }
}

/** Sixteen turns, as cosines and sines, that a pixel picks one of to turn a pattern by. */
const turnCos = Float64Array.from({ length: 16 }, (_, index) => Math.cos(index * Math.PI / 8))
const turnSin = Float64Array.from({ length: 16 }, (_, index) => Math.sin(index * Math.PI / 8))

// A shadow's taps: four far apart first, which settle most points, in full light or full shadow;
// the spiral's sixteen only where they disagree, at the edge of a shadow.
const shadowTaps = (() => {
  const { xs, ys } = spiral(16)
  return { xs: Float64Array.from([0.85, 0, -0.85, 0, ...xs]), ys: Float64Array.from([0, 0.85, 0, -0.85, ...ys]), count: 20 }
})()
const focusTaps = [spiral(12), spiral(24), spiral(40), spiral(64)] as const

/** A disc's taps at one radius, in whole pixels, turned each of the sixteen ways, and how far each is. */
interface Offsets {
  readonly count: number
  readonly dx: Int16Array
  readonly dy: Int16Array
  readonly apart: Float32Array
}

/** Taps for a radius, in steps of half a pixel, made once and kept. */
const offsetsFor = (() => {
  const made = new Map<number, Offsets>()
  return (radius: number): Offsets => {
    const step = Math.round(radius * 2)
    const held = made.get(step)
    if (held !== undefined) return held
    const r = step / 2
    const taps = r < 2 ? focusTaps[0] : r < 4 ? focusTaps[1] : r < 6 ? focusTaps[2] : focusTaps[3]
    const dx = new Int16Array(16 * taps.count)
    const dy = new Int16Array(16 * taps.count)
    const apart = new Float32Array(taps.count)
    for (let turn = 0; turn < 16; turn++) {
      const cosine = turnCos[turn] ?? 1
      const sine = turnSin[turn] ?? 0
      for (let tap = 0; tap < taps.count; tap++) {
        const tx = taps.xs[tap] ?? 0
        const ty = taps.ys[tap] ?? 0
        dx[turn * taps.count + tap] = Math.floor(0.5 + (tx * cosine - ty * sine) * r)
        dy[turn * taps.count + tap] = Math.floor(0.5 + (tx * sine + ty * cosine) * r)
      }
    }
    for (let tap = 0; tap < taps.count; tap++) apart[tap] = (taps.distances[tap] ?? 0) * r
    const offsets = { count: taps.count, dx, dy, apart }
    made.set(step, offsets)
    return offsets
  }
})()

/** Sixteen sets of points in a ball of radius 1, nearer the middle more often, for occlusion. */
const occlusionKernels = Array.from({ length: 16 }, (_, set) => {
  const points = new Float64Array(12 * 3)
  for (let index = 0; index < 12; index++) {
    // A direction from two hashed numbers, then a length that favors the middle.
    const z = hash(set, index, 1) * 2 - 1
    const angle = hash(set, index, 2) * Math.PI * 2
    const across = Math.sqrt(1 - z * z)
    const length = 0.15 + 0.85 * ((index + hash(set, index, 3)) / 12) ** 2
    points[index * 3] = across * Math.cos(angle) * length
    points[index * 3 + 1] = across * Math.sin(angle) * length
    points[index * 3 + 2] = z * length
  }
  return points
})

// The shadow map: depths of the things that cast shadows, seen from the light.

interface ShadowMap {
  readonly size: number
  readonly depth: Float32Array
  /** Across and up the map, and toward the light. */
  readonly across: Vec
  readonly upward: Vec
  readonly toward: Vec
  readonly left: number
  readonly bottom: number
  /** World units a texel. */
  readonly texel: number
  /** How far a shadow's edge spreads, in texels. */
  readonly radius: number
}

const shadowMap = (items: ReadonlyArray<Item>, toward: Vec, softness: number, size: number, memory: Scratch): ShadowMap | undefined => {
  const casters = items.filter((item) => item.shadow)
  if (casters.length === 0) return undefined
  const across = unit(cross(Math.abs(toward[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0], toward))
  const upward = cross(toward, across)
  const total = casters.reduce((sum, item) => sum + item.mesh.positions.length / 3, 0)
  const placed = floats(memory, "shadow-points", total * 3)
  const coordinates = floats(memory, "shadow-uvs", total * 2)
  const texel4 = new Float64Array(4)
  let [left, right, bottom, top] = [Infinity, -Infinity, Infinity, -Infinity]
  let offset = 0
  for (const { mesh, matrix, texture } of casters) {
    const m = (index: number) => matrix[index] ?? 0
    if (texture !== undefined && mesh.uvs !== undefined) coordinates.set(mesh.uvs.subarray(0, (mesh.positions.length / 3) * 2), (offset / 3) * 2)
    for (let index = 0; index < mesh.positions.length; index += 3) {
      const x = mesh.positions[index] ?? 0
      const y = mesh.positions[index + 1] ?? 0
      const z = mesh.positions[index + 2] ?? 0
      const wx = m(0) * x + m(1) * y + m(2) * z + m(3)
      const wy = m(4) * x + m(5) * y + m(6) * z + m(7)
      const wz = m(8) * x + m(9) * y + m(10) * z + m(11)
      const u = wx * across[0] + wy * across[1] + wz * across[2]
      const v = wx * upward[0] + wy * upward[1] + wz * upward[2]
      placed[offset++] = u
      placed[offset++] = v
      // Distance along the light's way: farther from the light is more.
      placed[offset++] = -(wx * toward[0] + wy * toward[1] + wz * toward[2])
      left = Math.min(left, u)
      right = Math.max(right, u)
      bottom = Math.min(bottom, v)
      top = Math.max(top, v)
    }
  }
  const extent = Math.max(right - left, top - bottom, 1e-6)
  const pad = extent * 0.02 + softness
  const texel = (extent + pad * 2) / size
  left -= pad
  bottom -= pad
  const depth = floats(memory, "shadow", size * size)
  depth.fill(Infinity, 0, size * size)
  offset = 0
  for (const { mesh, texture } of casters) {
    const base = offset
    const { triangles } = mesh
    const cutout = texture !== undefined
    for (let triangle = 0; triangle + 2 < triangles.length; triangle += 3) {
      const a = base + (triangles[triangle] ?? 0) * 3
      const b = base + (triangles[triangle + 1] ?? 0) * 3
      const c = base + (triangles[triangle + 2] ?? 0) * 3
      const xa = ((placed[a] ?? 0) - left) / texel
      const ya = ((placed[a + 1] ?? 0) - bottom) / texel
      const xb = ((placed[b] ?? 0) - left) / texel
      const yb = ((placed[b + 1] ?? 0) - bottom) / texel
      const xc = ((placed[c] ?? 0) - left) / texel
      const yc = ((placed[c + 1] ?? 0) - bottom) / texel
      const da = placed[a + 2] ?? 0
      const db = placed[b + 2] ?? 0
      const dc = placed[c + 2] ?? 0
      const area = (xb - xa) * (yc - ya) - (yb - ya) * (xc - xa)
      if (area === 0) continue
      const x0 = Math.max(0, Math.floor(Math.min(xa, xb, xc)))
      const x1 = Math.min(size - 1, Math.ceil(Math.max(xa, xb, xc)))
      const y0 = Math.max(0, Math.floor(Math.min(ya, yb, yc)))
      const y1 = Math.min(size - 1, Math.ceil(Math.max(ya, yb, yc)))
      for (let y = y0; y <= y1; y++) {
        const py = y + 0.5
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5
          const b0 = ((xb - px) * (yc - py) - (yb - py) * (xc - px)) / area
          const b1 = ((xc - px) * (ya - py) - (yc - py) * (xa - px)) / area
          const b2 = 1 - b0 - b1
          if (b0 < 0 || b1 < 0 || b2 < 0) continue
          const d = b0 * da + b1 * db + b2 * dc
          const cell = y * size + x
          if (d >= (depth[cell] ?? Infinity)) continue
          // A texture's holes let the light through.
          if (cutout) {
            const [ua, ub, uc] = [(a / 3) * 2, (b / 3) * 2, (c / 3) * 2]
            sample(texture, b0 * (coordinates[ua] ?? 0) + b1 * (coordinates[ub] ?? 0) + b2 * (coordinates[uc] ?? 0),
              b0 * (coordinates[ua + 1] ?? 0) + b1 * (coordinates[ub + 1] ?? 0) + b2 * (coordinates[uc + 1] ?? 0), texel4)
            if ((texel4[3] ?? 0) < 0.5) continue
          }
          depth[cell] = d
        }
      }
    }
    offset += mesh.positions.length
  }
  return { size, depth, across, upward, toward, left, bottom, texel, radius: Math.max(1, softness / texel) }
}

/** The share of sunlight that reaches a point, its normal, from the shadow map: 1 in full light. */
const sunlit = (map: ShadowMap, px: number, py: number, pz: number, nx: number, ny: number, nz: number, facing: number, sx: number, sy: number) => {
  const { size, depth, across, upward, toward, texel, radius } = map
  // Pushed out along its normal, so a surface doesn't shadow itself.
  const ox = px + nx * texel * 1.5
  const oy = py + ny * texel * 1.5
  const oz = pz + nz * texel * 1.5
  const u = (ox * across[0] + oy * across[1] + oz * across[2] - map.left) / texel
  const v = (ox * upward[0] + oy * upward[1] + oz * upward[2] - map.bottom) / texel
  const d = -(ox * toward[0] + oy * toward[1] + oz * toward[2])
  // A surface turned from the light reaches farther in depth across the spread of an edge.
  const slope = Math.min(4, Math.sqrt(Math.max(0, 1 - facing * facing)) / Math.max(facing, 0.05))
  const bias = texel * (1 + Math.min(radius, 6) * slope * 0.5)
  const turn = Math.floor(hash(sx, sy) * 16)
  const cosine = turnCos[turn] ?? 1
  const sine = turnSin[turn] ?? 0
  let lit = 0
  for (let tap = 0; tap < shadowTaps.count; tap++) {
    const tx = shadowTaps.xs[tap] ?? 0
    const ty = shadowTaps.ys[tap] ?? 0
    const x = Math.floor(u + (tx * cosine - ty * sine) * radius)
    const y = Math.floor(v + (tx * sine + ty * cosine) * radius)
    if (x < 0 || y < 0 || x >= size || y >= size || d - bias <= (depth[y * size + x] ?? Infinity)) lit++
    if (tap === 3 && (lit === 0 || lit === 4)) return lit / 4
  }
  return lit / shadowTaps.count
}

/** A texel of `texture` at `u`, `v`, repeated past its edges, as RGBA from 0 to 1. */
const sample = (texture: Texture, u: number, v: number, out: Float64Array) => {
  const { width, height, rgba } = texture
  const fu = (u - Math.floor(u)) * width
  const fv = (v - Math.floor(v)) * height
  if (texture.sampling === "pixelated") {
    const at = (Math.min(height - 1, Math.floor(fv)) * width + Math.min(width - 1, Math.floor(fu))) * 4
    for (let channel = 0; channel < 4; channel++) out[channel] = (rgba[at + channel] ?? 0) / 255
    return
  }
  const x = Math.floor(fu - 0.5)
  const y = Math.floor(fv - 0.5)
  const tx = fu - 0.5 - x
  const ty = fv - 0.5 - y
  const x0 = ((x % width) + width) % width
  const x1 = (x0 + 1) % width
  const y0 = ((y % height) + height) % height
  const y1 = (y0 + 1) % height
  for (let channel = 0; channel < 4; channel++) {
    const a = rgba[(y0 * width + x0) * 4 + channel] ?? 0
    const b = rgba[(y0 * width + x1) * 4 + channel] ?? 0
    const c = rgba[(y1 * width + x0) * 4 + channel] ?? 0
    const d = rgba[(y1 * width + x1) * 4 + channel] ?? 0
    out[channel] = ((a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty) / 255
  }
}

// A triangle's corners as the rasterizer takes them: view position, world position, normal,
// texture coordinates and color, one after another.
const STRIDE = 14
// Nothing nearer a perspective camera than this is drawn: triangles that reach behind it are cut here.
const NEAR = 1e-3

/** Draws one world into premultiplied RGBA, four numbers a pixel, `width` by `height`. */
const render = (
  world: World,
  width: number,
  height: number,
  meshes: Readonly<Record<string, Mesh>>,
  textures: Readonly<Record<string, Texture>>,
  memory: Scratch,
): Float32Array => {
  const samples = world.samples ?? 1
  const W = width * samples
  const H = height * samples
  const view = viewOf(world.camera)
  const { eye, right, up, forward, perspective } = view
  const factor = view.scale * H
  const light = world.light
  const toward = unit(light?.direction ?? [-1, 2, 1.5])
  const [lx, ly, lz] = toward
  const ambient = light?.ambient ?? 0.3
  const [sunR, sunG, sunB] = channels(light?.color ?? "#FFFFFF")
  const [skyR, skyG, skyB] = channels(light?.sky ?? "#FFFFFF")
  const [groundR, groundG, groundB] = channels(light?.ground ?? light?.sky ?? "#FFFFFF")

  const items: Array<Item> = []
  flatten(world.things, identity, meshes, textures, items)
  // Nearest first, so the depth buffer turns away what's hidden before it's lit.
  const distance = (item: Item) =>
    ((item.matrix[3] ?? 0) - eye[0]) * forward[0] + ((item.matrix[7] ?? 0) - eye[1]) * forward[1] + ((item.matrix[11] ?? 0) - eye[2]) * forward[2]
  items.sort((a, b) => distance(a) - distance(b))

  const map = light?.shadow === undefined
    ? undefined
    : shadowMap(items, toward, light.shadow.softness ?? 0.05, Math.min(4096, Math.max(1024, 2 * Math.max(width, height))), memory)
  const occlusion = world.occlusion
  const depth = floats(memory, "depth", W * H)
  depth.fill(Infinity, 0, W * H)
  const color = floats(memory, "color", W * H * 3)
  const facing = occlusion === undefined ? undefined : signed(memory, "facing", W * H * 3)
  const corners = new Float64Array(STRIDE * 7)
  const texel = new Float64Array(4)
  /** One of a triangle's values, at weights `c0`, `c1`, `c2` of its corners at `A`, `B` and `C`. */
  const mixed = (offset: number, c0: number, c1: number, c2: number, A: number, B: number, C: number) =>
    c0 * (corners[A + offset] ?? 0) + c1 * (corners[B + offset] ?? 0) + c2 * (corners[C + offset] ?? 0)

  for (const item of items) {
    const { mesh, matrix, normal, tint, texture } = item
    const m = (index: number) => matrix[index] ?? 0
    const k = (index: number) => normal[index] ?? 0
    const [m0, m1, m2, m3, m4, m5, m6, m7, m8, m9, m10, m11] = [m(0), m(1), m(2), m(3), m(4), m(5), m(6), m(7), m(8), m(9), m(10), m(11)]
    const [k0, k1, k2, k3, k4, k5, k6, k7, k8] = [k(0), k(1), k(2), k(3), k(4), k(5), k(6), k(7), k(8)]
    const [tintR, tintG, tintB] = tint
    const { positions, normals, uvs, colors, triangles } = mesh
    const count = positions.length / 3
    const placed = floats(memory, "placed", count * 3)
    const turned = floats(memory, "turned", count * 3)
    const seen = floats(memory, "seen", count * 3)
    for (let index = 0; index < count * 3; index += 3) {
      const x = positions[index] ?? 0
      const y = positions[index + 1] ?? 0
      const z = positions[index + 2] ?? 0
      const wx = m0 * x + m1 * y + m2 * z + m3
      const wy = m4 * x + m5 * y + m6 * z + m7
      const wz = m8 * x + m9 * y + m10 * z + m11
      placed[index] = wx
      placed[index + 1] = wy
      placed[index + 2] = wz
      const nx = normals[index] ?? 0
      const ny = normals[index + 1] ?? 0
      const nz = normals[index + 2] ?? 0
      const tx = k0 * nx + k1 * ny + k2 * nz
      const ty = k3 * nx + k4 * ny + k5 * nz
      const tz = k6 * nx + k7 * ny + k8 * nz
      const length = Math.hypot(tx, ty, tz) || 1
      turned[index] = tx / length
      turned[index + 1] = ty / length
      turned[index + 2] = tz / length
      const rx = wx - eye[0]
      const ry = wy - eye[1]
      const rz = wz - eye[2]
      seen[index] = rx * right[0] + ry * right[1] + rz * right[2]
      seen[index + 1] = rx * up[0] + ry * up[1] + rz * up[2]
      seen[index + 2] = rx * forward[0] + ry * forward[1] + rz * forward[2]
    }

    /** Copies vertex `index` into corner `slot`. */
    const corner = (slot: number, index: number) => {
      const at = slot * STRIDE
      for (let axis = 0; axis < 3; axis++) {
        corners[at + axis] = seen[index * 3 + axis] ?? 0
        corners[at + 3 + axis] = placed[index * 3 + axis] ?? 0
        corners[at + 6 + axis] = turned[index * 3 + axis] ?? 0
        corners[at + 11 + axis] = colors === undefined ? 1 : colors[index * 3 + axis] ?? 1
      }
      corners[at + 9] = uvs?.[index * 2] ?? 0
      corners[at + 10] = uvs?.[index * 2 + 1] ?? 0
    }

    /** Fills the triangle of corners `a`, `b` and `c`, its normals turned by `side`. */
    const fill = (a: number, b: number, c: number, side: number) => {
      const A = a * STRIDE
      const B = b * STRIDE
      const C = c * STRIDE
      const za = corners[A + 2] ?? 0
      const zb = corners[B + 2] ?? 0
      const zc = corners[C + 2] ?? 0
      const fa = perspective ? factor / za : factor
      const fb = perspective ? factor / zb : factor
      const fc = perspective ? factor / zc : factor
      const xa = W / 2 + (corners[A] ?? 0) * fa
      const ya = H / 2 - (corners[A + 1] ?? 0) * fa
      const xb = W / 2 + (corners[B] ?? 0) * fb
      const yb = H / 2 - (corners[B + 1] ?? 0) * fb
      const xc = W / 2 + (corners[C] ?? 0) * fc
      const yc = H / 2 - (corners[C + 1] ?? 0) * fc
      const area = (xb - xa) * (yc - ya) - (yb - ya) * (xc - xa)
      if (area === 0 || !Number.isFinite(area)) return
      const x0 = Math.max(0, Math.floor(Math.min(xa, xb, xc)))
      const x1 = Math.min(W - 1, Math.ceil(Math.max(xa, xb, xc)))
      const y0 = Math.max(0, Math.floor(Math.min(ya, yb, yc)))
      const y1 = Math.min(H - 1, Math.ceil(Math.max(ya, yb, yc)))
      if (x0 > x1 || y0 > y1) return
      // Perspective interpolates by the reciprocal of depth; orthographic, straight.
      const qa = perspective ? 1 / za : 1
      const qb = perspective ? 1 / zb : 1
      const qc = perspective ? 1 / zc : 1
      for (let y = y0; y <= y1; y++) {
        const py = y + 0.5
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5
          const b0 = ((xb - px) * (yc - py) - (yb - py) * (xc - px)) / area
          const b1 = ((xc - px) * (ya - py) - (yc - py) * (xa - px)) / area
          const b2 = 1 - b0 - b1
          if (b0 < 0 || b1 < 0 || b2 < 0) continue
          const weight = b0 * qa + b1 * qb + b2 * qc
          const z = perspective ? 1 / weight : b0 * za + b1 * zb + b2 * zc
          const pixel = y * W + x
          if (z >= (depth[pixel] ?? Infinity)) continue
          const c0 = b0 * qa / weight
          const c1 = b1 * qb / weight
          const c2 = b2 * qc / weight
          let albedoR = tintR
          let albedoG = tintG
          let albedoB = tintB
          if (texture !== undefined) {
            sample(texture, mixed(9, c0, c1, c2, A, B, C), mixed(10, c0, c1, c2, A, B, C), texel)
            // A texture's clear parts are holes: a cutout, a sprite on a card.
            if ((texel[3] ?? 0) < 0.5) continue
            albedoR *= texel[0] ?? 1
            albedoG *= texel[1] ?? 1
            albedoB *= texel[2] ?? 1
          }
          depth[pixel] = z
          let nx = side * mixed(6, c0, c1, c2, A, B, C)
          let ny = side * mixed(7, c0, c1, c2, A, B, C)
          let nz = side * mixed(8, c0, c1, c2, A, B, C)
          const length = Math.hypot(nx, ny, nz) || 1
          nx /= length
          ny /= length
          nz /= length
          const lambert = nx * lx + ny * ly + nz * lz
          let direct = lambert > 0 ? lambert : 0
          if (direct > 0 && map !== undefined) direct *= sunlit(map, mixed(3, c0, c1, c2, A, B, C), mixed(4, c0, c1, c2, A, B, C), mixed(5, c0, c1, c2, A, B, C), nx, ny, nz, lambert, x, y)
          // Light from everywhere: the sky's from above, the ground's from below.
          const skyward = 0.5 + 0.5 * ny
          const lightR = ambient * (groundR + (skyR - groundR) * skyward) + (1 - ambient) * sunR * direct
          const lightG = ambient * (groundG + (skyG - groundG) * skyward) + (1 - ambient) * sunG * direct
          const lightB = ambient * (groundB + (skyB - groundB) * skyward) + (1 - ambient) * sunB * direct
          color[pixel * 3] = albedoR * mixed(11, c0, c1, c2, A, B, C) * lightR
          color[pixel * 3 + 1] = albedoG * mixed(12, c0, c1, c2, A, B, C) * lightG
          color[pixel * 3 + 2] = albedoB * mixed(13, c0, c1, c2, A, B, C) * lightB
          if (facing !== undefined) {
            facing[pixel * 3] = Math.round(127 * (nx * right[0] + ny * right[1] + nz * right[2]))
            facing[pixel * 3 + 1] = Math.round(127 * (nx * up[0] + ny * up[1] + nz * up[2]))
            facing[pixel * 3 + 2] = Math.round(127 * (nx * forward[0] + ny * forward[1] + nz * forward[2]))
          }
        }
      }
    }

    for (let triangle = 0; triangle + 2 < triangles.length; triangle += 3) {
      const i0 = triangles[triangle] ?? 0
      const i1 = triangles[triangle + 1] ?? 0
      const i2 = triangles[triangle + 2] ?? 0
      const z0 = seen[i0 * 3 + 2] ?? 0
      const z1 = seen[i1 * 3 + 2] ?? 0
      const z2 = seen[i2 * 3 + 2] ?? 0
      if (perspective && z0 < NEAR && z1 < NEAR && z2 < NEAR) continue
      // Faces turned away from the camera are behind the ones turned toward it: skip them.
      const w0: Vec = [placed[i0 * 3] ?? 0, placed[i0 * 3 + 1] ?? 0, placed[i0 * 3 + 2] ?? 0]
      const w1: Vec = [placed[i1 * 3] ?? 0, placed[i1 * 3 + 1] ?? 0, placed[i1 * 3 + 2] ?? 0]
      const w2: Vec = [placed[i2 * 3] ?? 0, placed[i2 * 3 + 1] ?? 0, placed[i2 * 3 + 2] ?? 0]
      const outward = cross(subtract(w1, w0), subtract(w2, w0))
      const toCamera: Vec = perspective ? subtract(eye, w0) : [-forward[0], -forward[1], -forward[2]]
      // A mesh drawn on both sides lights a face turned away by its other side.
      const away = (dot(outward, toCamera) <= 0) !== item.mirrored
      if (away && mesh.doubleSided !== true) continue
      const side = away ? -1 : 1
      corner(0, i0)
      corner(1, i1)
      corner(2, i2)
      if (!perspective || (z0 >= NEAR && z1 >= NEAR && z2 >= NEAR)) {
        fill(0, 1, 2, side)
        continue
      }
      // Cut where it crosses the near plane: what's left is a triangle or a quad, drawn as two.
      let made = 3
      for (let edge = 0; edge < 3; edge++) {
        const from = edge * STRIDE
        const to = ((edge + 1) % 3) * STRIDE
        const zFrom = corners[from + 2] ?? 0
        const zTo = corners[to + 2] ?? 0
        if (zFrom >= NEAR) {
          corners.copyWithin(made * STRIDE, from, from + STRIDE)
          made++
        }
        if ((zFrom >= NEAR) !== (zTo >= NEAR)) {
          const t = (NEAR - zFrom) / (zTo - zFrom)
          for (let offset = 0; offset < STRIDE; offset++) {
            const start = corners[from + offset] ?? 0
            corners[made * STRIDE + offset] = start + ((corners[to + offset] ?? 0) - start) * t
          }
          made++
        }
      }
      if (made >= 6) fill(3, 4, 5, side)
      if (made === 7) fill(3, 5, 6, side)
    }
  }

  // Ambient occlusion: how much of the space around each pixel's point other things fill.
  const shade = occlusion === undefined || facing === undefined
    ? undefined
    : occlude(depth, facing, { W, H, width, height, samples, factor, perspective, radius: occlusion.radius, strength: occlusion.strength ?? 1 }, memory)

  // Averages each pixel's samples, darkened and fogged; the share of them covered is its alpha.
  const fog = world.fog
  const [fogR, fogG, fogB] = channels(fog?.color ?? "#000000")
  const fogNear = fog?.near ?? 0
  const fogSpan = fog === undefined ? 1 : Math.max(1e-9, fog.far - fog.near)
  const background = world.background === undefined ? undefined : channels(world.background)
  const picture = floats(memory, "picture", width * height * 4)
  const nearest = floats(memory, "nearest", width * height)
  const area = samples * samples
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x
      const darken = shade?.[pixel] ?? 1
      let r = 0
      let g = 0
      let b = 0
      let covered = 0
      let closest = Infinity
      for (let dy = 0; dy < samples; dy++) {
        for (let dx = 0; dx < samples; dx++) {
          const at = (y * samples + dy) * W + x * samples + dx
          const z = depth[at] ?? Infinity
          if (z === Infinity) {
            if (background === undefined) continue
            r += background[0]
            g += background[1]
            b += background[2]
          } else {
            const mist = fog === undefined ? 0 : Math.min(1, Math.max(0, (z - fogNear) / fogSpan))
            r += (color[at * 3] ?? 0) * darken * (1 - mist) + fogR * mist
            g += (color[at * 3 + 1] ?? 0) * darken * (1 - mist) + fogG * mist
            b += (color[at * 3 + 2] ?? 0) * darken * (1 - mist) + fogB * mist
            closest = Math.min(closest, z)
          }
          covered++
        }
      }
      picture[pixel * 4] = r / area
      picture[pixel * 4 + 1] = g / area
      picture[pixel * 4 + 2] = b / area
      picture[pixel * 4 + 3] = covered / area
      nearest[pixel] = closest
    }
  }
  const focus = world.camera.focus
  if (focus === undefined) return picture
  const distanceToTarget = dot(subtract(world.camera.target ?? [0, 0, 0], eye), forward)
  return defocus(picture, nearest, { width, height, distance: focus.distance ?? Math.max(1e-3, distanceToTarget), blur: focus.blur * height }, memory)
}

/** Occlusion for each pixel, from 0, hidden, to 1, open, read from the samples' depths and normals. */
const occlude = (depth: Float32Array, facing: Int8Array, options: {
  readonly W: number
  readonly H: number
  readonly width: number
  readonly height: number
  readonly samples: number
  readonly factor: number
  readonly perspective: boolean
  readonly radius: number
  readonly strength: number
}, memory: Scratch) => {
  const { W, H, width, height, samples, factor, perspective, radius, strength } = options
  const raw = floats(memory, "occlusion-raw", width * height)
  const middle = samples >> 1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x
      const sx = x * samples + middle
      const sy = y * samples + middle
      const at = sy * W + sx
      const z = depth[at] ?? Infinity
      if (z === Infinity) {
        raw[pixel] = 1
        continue
      }
      const spread = perspective ? z / factor : 1 / factor
      const px = (sx + 0.5 - W / 2) * spread
      const py = -(sy + 0.5 - H / 2) * spread
      const nx = (facing[at * 3] ?? 0) / 127
      const ny = (facing[at * 3 + 1] ?? 0) / 127
      const nz = (facing[at * 3 + 2] ?? 0) / 127
      const kernel = occlusionKernels[(y & 3) * 4 + (x & 3)] ?? new Float64Array()
      let hidden = 0
      for (let index = 0; index < kernel.length; index += 3) {
        let kx = kernel[index] ?? 0
        let ky = kernel[index + 1] ?? 0
        let kz = kernel[index + 2] ?? 0
        // Only the half of the ball in front of the surface.
        if (kx * nx + ky * ny + kz * nz < 0) {
          kx = -kx
          ky = -ky
          kz = -kz
        }
        const qx = px + kx * radius
        const qy = py + ky * radius
        const qz = z + kz * radius
        if (perspective && qz <= NEAR) continue
        const scale = perspective ? factor / qz : factor
        const ix = Math.floor(W / 2 + qx * scale)
        const iy = Math.floor(H / 2 - qy * scale)
        if (ix < 0 || iy < 0 || ix >= W || iy >= H) continue
        const there = depth[iy * W + ix] ?? Infinity
        if (there < qz - radius * 0.03) {
          // Something far in front of the point, not beside it, doesn't count.
          const near = radius / Math.abs(z - there)
          hidden += near >= 1 ? 1 : near
        }
      }
      raw[pixel] = 1 - hidden / (kernel.length / 3)
    }
  }
  // The four by four pattern of kernels blurred away, across pixels at about the same depth.
  const smooth = floats(memory, "occlusion", width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x
      const z = depth[(y * samples + middle) * W + x * samples + middle] ?? Infinity
      if (z === Infinity) {
        smooth[pixel] = 1
        continue
      }
      let sum = 0
      let weight = 0
      for (let dy = -2; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= height) continue
        for (let dx = -2; dx <= 1; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= width) continue
          const there = depth[(yy * samples + middle) * W + xx * samples + middle] ?? Infinity
          if (Math.abs(there - z) > radius) continue
          sum += raw[yy * width + xx] ?? 1
          weight++
        }
      }
      const open = weight === 0 ? 1 : sum / weight
      smooth[pixel] = 1 - strength * (1 - open)
    }
  }
  return smooth
}

/**
 * Depth of field: each pixel spread over a disc as wide as it's out of focus, gathered back. A
 * sharp thing in front keeps its edge; a blurred one in front spreads over what's behind it. The
 * gathering runs on a picture half as wide and tall, and each pixel takes from it as much as it's
 * out of focus, so a sharp pixel stays as sharp as it was drawn.
 */
const defocus = (picture: Float32Array, nearest: Float32Array, options: {
  readonly width: number
  readonly height: number
  readonly distance: number
  /** How wide, in pixels, the disc of something infinitely far away is. */
  readonly blur: number
}, memory: Scratch) => {
  const { width, height, distance, blur } = options
  const widest = Math.min(blur * 3, height * 0.08)
  const discOf = (z: number) => z === Infinity ? blur : Math.min(widest, blur * Math.abs(1 - distance / Math.max(z, 1e-6)))
  // Half the size: each pixel the average of four, at the nearest of their depths.
  const w = Math.ceil(width / 2)
  const h = Math.ceil(height / 2)
  const small = floats(memory, "focus-small", w * h * 4)
  const smallDepth = floats(memory, "focus-depth", w * h)
  const smallDisc = floats(memory, "focus-disc", w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let count = 0
      let closest = Infinity
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const fx = x * 2 + dx
          const fy = y * 2 + dy
          if (fx >= width || fy >= height) continue
          const at = fy * width + fx
          r += picture[at * 4] ?? 0
          g += picture[at * 4 + 1] ?? 0
          b += picture[at * 4 + 2] ?? 0
          a += picture[at * 4 + 3] ?? 0
          closest = Math.min(closest, nearest[at] ?? Infinity)
          count++
        }
      }
      const at = y * w + x
      small[at * 4] = r / count
      small[at * 4 + 1] = g / count
      small[at * 4 + 2] = b / count
      small[at * 4 + 3] = a / count
      smallDepth[at] = closest
      smallDisc[at] = discOf(closest) / 2
    }
  }
  // The widest disc in each tile and its neighbors bounds how far a pixel gathers from.
  const tile = 8
  const columns = Math.ceil(w / tile)
  const rows = Math.ceil(h / tile)
  const widestIn = new Float32Array(columns * rows)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const index = Math.floor(y / tile) * columns + Math.floor(x / tile)
      widestIn[index] = Math.max(widestIn[index] ?? 0, smallDisc[y * w + x] ?? 0)
    }
  }
  const reach = new Float32Array(columns * rows)
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      let most = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [r, c] = [row + dy, column + dx]
          if (r >= 0 && c >= 0 && r < rows && c < columns) most = Math.max(most, widestIn[r * columns + c] ?? 0)
        }
      }
      reach[row * columns + column] = Math.min(most, tile)
    }
  }
  const blurred = floats(memory, "focus-blurred", w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const pixel = y * w + x
      const radius = reach[Math.floor(y / tile) * columns + Math.floor(x / tile)] ?? 0
      const own = smallDisc[pixel] ?? 0
      const z = smallDepth[pixel] ?? Infinity
      let r = small[pixel * 4] ?? 0
      let g = small[pixel * 4 + 1] ?? 0
      let b = small[pixel * 4 + 2] ?? 0
      let a = small[pixel * 4 + 3] ?? 0
      if (radius >= 0.5) {
        let weight = 1
        const offsets = offsetsFor(radius)
        const { count, dx, dy, apart: distances } = offsets
        const base = Math.floor(hash(x, y, 7) * 16) * count
        for (let tap = 0; tap < count; tap++) {
          let qx = x + (dx[base + tap] ?? 0)
          let qy = y + (dy[base + tap] ?? 0)
          if (qx < 0) qx = 0
          else if (qx >= w) qx = w - 1
          if (qy < 0) qy = 0
          else if (qy >= h) qy = h - 1
          const there = qy * w + qx
          const apart = distances[tap] ?? 0
          // It reaches this pixel if its own disc is that wide; behind this pixel, only as far as this one's is.
          let reaches = (smallDisc[there] ?? 0) - apart + 0.5
          if ((smallDepth[there] ?? Infinity) > z) reaches = Math.min(reaches, own - apart + 0.5)
          if (reaches <= 0) continue
          if (reaches > 1) reaches = 1
          r += (small[there * 4] ?? 0) * reaches
          g += (small[there * 4 + 1] ?? 0) * reaches
          b += (small[there * 4 + 2] ?? 0) * reaches
          a += (small[there * 4 + 3] ?? 0) * reaches
          weight += reaches
        }
        r /= weight
        g /= weight
        b /= weight
        a /= weight
      }
      blurred[pixel * 4] = r
      blurred[pixel * 4 + 1] = g
      blurred[pixel * 4 + 2] = b
      blurred[pixel * 4 + 3] = a
    }
  }
  // Each pixel: as drawn while it's sharp, the blurred picture, scaled back up, once it isn't.
  const out = floats(memory, "focused", width * height * 4)
  for (let y = 0; y < height; y++) {
    const sy = Math.min(h - 1, Math.max(0, (y + 0.5) / 2 - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(h - 1, y0 + 1)
    const ty = sy - y0
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x
      const z = nearest[pixel] ?? Infinity
      // A disc narrower than a pixel doesn't show; one two pixels wide shows wholly.
      const mix = Math.min(1, Math.max(0, discOf(z) - 1))
      if (mix === 0) {
        for (let channel = 0; channel < 4; channel++) out[pixel * 4 + channel] = picture[pixel * 4 + channel] ?? 0
        continue
      }
      const sx = Math.min(w - 1, Math.max(0, (x + 0.5) / 2 - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(w - 1, x0 + 1)
      const tx = sx - x0
      // Scaled up from the four nearest, those at this pixel's depth only, so a sharp edge's
      // color doesn't creep into the blur beside it.
      const near = (at: number, weight: number) => {
        const there = smallDepth[at] ?? Infinity
        return there === z || Math.abs(there - z) <= 0.1 * Math.min(there, z) ? weight : weight * 1e-3
      }
      const wa = near(y0 * w + x0, (1 - tx) * (1 - ty))
      const wb = near(y0 * w + x1, tx * (1 - ty))
      const wc = near(y1 * w + x0, (1 - tx) * ty)
      const wd = near(y1 * w + x1, tx * ty)
      const total = wa + wb + wc + wd
      for (let channel = 0; channel < 4; channel++) {
        const soft = ((blurred[(y0 * w + x0) * 4 + channel] ?? 0) * wa + (blurred[(y0 * w + x1) * 4 + channel] ?? 0) * wb
          + (blurred[(y1 * w + x0) * 4 + channel] ?? 0) * wc + (blurred[(y1 * w + x1) * 4 + channel] ?? 0) * wd) / total
        const sharp = picture[pixel * 4 + channel] ?? 0
        out[pixel * 4 + channel] = sharp + (soft - sharp) * mix
      }
    }
  }
  return out
}

/**
 * Draws a world, or the average of its exposures, into a canvas: straight RGBA, clear where
 * nothing is drawn and partly clear at the edges of things.
 */
export const draw = (
  canvas: Pixels.Canvas,
  shot: World | Exposures,
  meshes: Readonly<Record<string, Mesh>>,
  textures: Readonly<Record<string, Texture>>,
  memory: Scratch,
) => {
  const { width, height, rgba } = canvas
  const worlds = "exposures" in shot ? shot.exposures : [shot]
  const length = width * height * 4
  let result: Float32Array
  const [first] = worlds
  if (worlds.length === 1 && first !== undefined) {
    result = render(first, width, height, meshes, textures, memory)
  } else {
    result = floats(memory, "exposed", length)
    result.fill(0, 0, length)
    for (const world of worlds) {
      const picture = render(world, width, height, meshes, textures, memory)
      for (let index = 0; index < length; index++) result[index] = (result[index] ?? 0) + (picture[index] ?? 0)
    }
    for (let index = 0; index < length; index++) result[index] = (result[index] ?? 0) / worlds.length
  }
  for (let pixel = 0; pixel < width * height; pixel++) {
    const alpha = result[pixel * 4 + 3] ?? 0
    if (alpha <= 0) continue
    const at = pixel * 4
    rgba[at] = Math.round(255 * Math.min(1, (result[at] ?? 0) / alpha))
    rgba[at + 1] = Math.round(255 * Math.min(1, (result[at + 1] ?? 0) / alpha))
    rgba[at + 2] = Math.round(255 * Math.min(1, (result[at + 2] ?? 0) / alpha))
    rgba[at + 3] = Math.round(255 * Math.min(1, alpha))
  }
}
