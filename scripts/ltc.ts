import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path } from "effect"

// The table Space's rectangle lights shine with: for each roughness and each angle the eye sees a
// surface from, the linearly transformed cosine closest to Space's own glossy reflection, as
// Heitz, Dupuy, Hill and Neubelt fit theirs ("Real-Time Polygonal-Light Shading with Linearly
// Transformed Cosines", 2016), here fitted again from the paper to the BRDF scene.wgsl draws with.
// A change to that BRDF fits it again:
//
//   bun scripts/ltc.ts          writes packages/space/native/src/frame/area/ltc.bin
//
// The fit is deterministic, a few minutes on one core. The file holds SIZE × SIZE cells, rows by
// angle (the square root of one minus the cosine between the normal and the eye, 0 to 1) and
// columns by roughness (0 to 1), eight little-endian floats a cell: the inverse transform's four
// entries that aren't 0 or 1 (row 0 column 0, row 0 column 2, row 2 column 0, row 2 column 2, the
// middle entry being 1), then how much light the lobe reflects in all, the share of that Schlick's
// glancing term weighs, and two zeros.

/** Cells a side. */
export const SIZE = 64
/** Samples a side of each integral the fit takes. */
const SAMPLES = 32

/** Space's glossy reflection, as `specular` in scene.wgsl has it, times the cosine toward the light,
 * for a white Fresnel: GGX's distribution, Schlick's masking with k = (r + 1)² / 8, over 4·n·v.
 * `view` and `light` are unit vectors round a normal along +z. */
export const reflection = (
  roughness: number,
  vx: number,
  vy: number,
  vz: number,
  lx: number,
  ly: number,
  lz: number,
): number => {
  if (vz <= 0 || lz <= 0) return 0
  const length = Math.hypot(vx + lx, vy + ly, vz + lz)
  if (length < 1e-12) return 0
  const hz = (vz + lz) / length
  const alpha = Math.max(roughness * roughness, 0.002)
  const a2 = alpha * alpha
  const denominator = hz * hz * (a2 - 1) + 1
  const distribution = a2 / (Math.PI * denominator * denominator)
  const k = ((roughness + 1) * (roughness + 1)) / 8
  const nv = Math.max(vz, 1e-4)
  const geometry = (nv / (nv * (1 - k) + k)) * (lz / (lz * (1 - k) + k))
  return (distribution * geometry) / (4 * nv)
}

// The halfway vectors of GGX at `alpha`, sampled by their distribution times their cosine, and the
// density of the light that reflects off them toward `view`.
const sampleReflection = (alpha: number, vx: number, vz: number, u1: number, u2: number, out: Float64Array): number => {
  const phi = 2 * Math.PI * u1
  const r = alpha * Math.sqrt(u2 / (1 - u2))
  let nx = r * Math.cos(phi)
  let ny = r * Math.sin(phi)
  let nz = 1
  const length = Math.hypot(nx, ny, nz)
  nx /= length
  ny /= length
  nz /= length
  const vh = vx * nx + vz * nz
  out[0] = -vx + 2 * nx * vh
  out[1] = 2 * ny * vh
  out[2] = -vz + 2 * nz * vh
  return vh
}

const reflectionDensity = (alpha: number, vx: number, vz: number, lx: number, ly: number, lz: number) => {
  const length = Math.hypot(vx + lx, ly, vz + lz)
  if (length < 1e-12) return 0
  const hx = (vx + lx) / length
  const hz = (vz + lz) / length
  const a2 = alpha * alpha
  const denominator = hz * hz * (a2 - 1) + 1
  const distribution = a2 / (Math.PI * denominator * denominator)
  return Math.abs((distribution * hz) / (4 * (vx * hx + vz * hz)))
}

/** A cosine lobe moved by `m`, a 3 × 3 matrix row by row, and scaled by `magnitude`. */
class Lobe {
  readonly m = new Float64Array(9)
  readonly inverse = new Float64Array(9)
  determinant = 1
  magnitude = 1
  // The frame it's fitted in, and its own spread along x and y and lean.
  readonly x = new Float64Array([1, 0, 0])
  readonly z = new Float64Array([0, 0, 1])
  m11 = 1
  m22 = 1
  m13 = 0

  update() {
    const [x0, , x2] = this.x
    const [z0, , z2] = this.z
    // [X Y Z] times [[m11, 0, m13], [0, m22, 0], [0, 0, 1]], Y being +y.
    const m = this.m
    m[0] = (x0 ?? 0) * this.m11
    m[1] = 0
    m[2] = (x0 ?? 0) * this.m13 + (z0 ?? 0)
    m[3] = 0
    m[4] = this.m22
    m[5] = 0
    m[6] = (x2 ?? 0) * this.m11
    m[7] = 0
    m[8] = (x2 ?? 0) * this.m13 + (z2 ?? 0)
    invert(m, this.inverse)
    this.determinant = Math.abs(det(m))
  }

  /** Its value toward unit `l`, and through `out[0]` its density there. */
  value(lx: number, ly: number, lz: number, out: Float64Array): number {
    const i = this.inverse
    const ox = (i[0] ?? 0) * lx + (i[1] ?? 0) * ly + (i[2] ?? 0) * lz
    const oy = (i[3] ?? 0) * lx + (i[4] ?? 0) * ly + (i[5] ?? 0) * lz
    const oz = (i[6] ?? 0) * lx + (i[7] ?? 0) * ly + (i[8] ?? 0) * lz
    const s = Math.hypot(ox, oy, oz)
    const cosine = Math.max(0, oz / s) / Math.PI
    const density = cosine / (this.determinant * s * s * s)
    out[0] = density
    return this.magnitude * density
  }

  sample(u1: number, u2: number, out: Float64Array) {
    const theta = Math.acos(Math.sqrt(u1))
    const phi = 2 * Math.PI * u2
    const ox = Math.sin(theta) * Math.cos(phi)
    const oy = Math.sin(theta) * Math.sin(phi)
    const oz = Math.cos(theta)
    const m = this.m
    const x = (m[0] ?? 0) * ox + (m[1] ?? 0) * oy + (m[2] ?? 0) * oz
    const y = (m[3] ?? 0) * ox + (m[4] ?? 0) * oy + (m[5] ?? 0) * oz
    const z = (m[6] ?? 0) * ox + (m[7] ?? 0) * oy + (m[8] ?? 0) * oz
    const length = Math.hypot(x, y, z)
    out[0] = x / length
    out[1] = y / length
    out[2] = z / length
  }
}

const det = (m: Float64Array) =>
  (m[0] ?? 0) * ((m[4] ?? 0) * (m[8] ?? 0) - (m[5] ?? 0) * (m[7] ?? 0)) -
  (m[1] ?? 0) * ((m[3] ?? 0) * (m[8] ?? 0) - (m[5] ?? 0) * (m[6] ?? 0)) +
  (m[2] ?? 0) * ((m[3] ?? 0) * (m[7] ?? 0) - (m[4] ?? 0) * (m[6] ?? 0))

const invert = (m: Float64Array, out: Float64Array) => {
  const d = det(m)
  const at = (row: number, column: number) => m[row * 3 + column] ?? 0
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) {
      const [r0, r1] = [0, 1, 2].filter((x) => x !== column)
      const [c0, c1] = [0, 1, 2].filter((x) => x !== row)
      const minor = at(r0 ?? 0, c0 ?? 0) * at(r1 ?? 0, c1 ?? 0) - at(r0 ?? 0, c1 ?? 0) * at(r1 ?? 0, c0 ?? 0)
      out[row * 3 + column] = (((row + column) % 2 === 0 ? 1 : -1) * minor) / d
    }
  }
}

/** What the reflection toward a view `theta` from the normal sends in all, the share of it Schlick's
 * glancing term weighs, and its average direction, in the plane of the view. */
const moments = (roughness: number, vx: number, vz: number) => {
  const alpha = Math.max(roughness * roughness, 0.002)
  const l = new Float64Array(3)
  let norm = 0
  let fresnel = 0
  let ax = 0
  let az = 0
  for (let j = 0; j < SAMPLES; j++) {
    for (let i = 0; i < SAMPLES; i++) {
      sampleReflection(alpha, vx, vz, (i + 0.5) / SAMPLES, (j + 0.5) / SAMPLES, l)
      const [lx = 0, ly = 0, lz = 0] = l
      const density = reflectionDensity(alpha, vx, vz, lx, ly, lz)
      if (density <= 0) continue
      const weight = reflection(roughness, vx, 0, vz, lx, ly, lz) / density
      const hx = vx + lx
      const hy = ly
      const hz = vz + lz
      const vh = (vx * hx + vz * hz) / Math.hypot(hx, hy, hz)
      norm += weight
      fresnel += weight * Math.pow(1 - Math.max(vh, 0), 5)
      ax += weight * lx
      az += weight * lz
    }
  }
  const n = SAMPLES * SAMPLES
  const length = Math.hypot(ax, az) || 1
  return { norm: norm / n, fresnel: fresnel / n, direction: [ax / length, az / length] as const }
}

// How far the lobe is from the reflection: the cube of their difference, sampled from both, as the
// paper's fit measures it.
const error = (lobe: Lobe, roughness: number, vx: number, vz: number) => {
  const alpha = Math.max(roughness * roughness, 0.002)
  const l = new Float64Array(3)
  const density = new Float64Array(1)
  let sum = 0
  for (let j = 0; j < SAMPLES; j++) {
    for (let i = 0; i < SAMPLES; i++) {
      const u1 = (i + 0.5) / SAMPLES
      const u2 = (j + 0.5) / SAMPLES
      for (const fromLobe of [true, false]) {
        if (fromLobe) lobe.sample(u1, u2, l)
        else sampleReflection(alpha, vx, vz, u1, u2, l)
        const [lx = 0, ly = 0, lz = 0] = l
        const brdf = reflection(roughness, vx, 0, vz, lx, ly, lz)
        const brdfDensity = lz > 0 ? reflectionDensity(alpha, vx, vz, lx, ly, lz) : 0
        const value = lobe.value(lx, ly, lz, density)
        const difference = Math.abs(brdf - value)
        const weight = (density[0] ?? 0) + brdfDensity
        if (weight > 0) sum += (difference * difference * difference) / weight
      }
    }
  }
  return sum / (SAMPLES * SAMPLES)
}

// Nelder and Mead's simplex, from `start`, each side `step` long.
const simplex = (f: (x: ReadonlyArray<number>) => number, start: ReadonlyArray<number>, step: number) => {
  const n = start.length
  const points = [start.slice(), ...start.map((_, i) => start.map((x, j) => (i === j ? x + step : x)))]
  const values = points.map(f)
  for (let iteration = 0; iteration < 100; iteration++) {
    const order = values.map((_, i) => i).sort((a, b) => (values[a] ?? 0) - (values[b] ?? 0))
    const sorted = order.map((i) => points[i] ?? [])
    const scores = order.map((i) => values[i] ?? 0)
    points.splice(0, points.length, ...sorted)
    values.splice(0, values.length, ...scores)
    const best = values[0] ?? 0
    const worst = values[n] ?? 0
    if (Math.abs(worst - best) < 1e-5 * (Math.abs(best) + Math.abs(worst)) + 1e-30) break
    const centroid = start.map((_, j) => points.slice(0, n).reduce((s, p) => s + (p[j] ?? 0), 0) / n)
    const along = (t: number) => centroid.map((c, j) => c + t * ((points[n]?.[j] ?? 0) - c))
    const reflected = along(-1)
    const fr = f(reflected)
    if (fr < best) {
      const expanded = along(-2)
      const fe = f(expanded)
      points[n] = fe < fr ? expanded : reflected
      values[n] = Math.min(fe, fr)
    } else if (fr < (values[n - 1] ?? 0)) {
      points[n] = reflected
      values[n] = fr
    } else {
      const contracted = fr < worst ? along(-0.5) : along(0.5)
      const fc = f(contracted)
      if (fc < Math.min(fr, worst)) {
        points[n] = contracted
        values[n] = fc
      } else {
        const first = points[0] ?? []
        for (let i = 1; i <= n; i++) {
          points[i] = (points[i] ?? []).map((x, j) => (first[j] ?? 0) + 0.5 * (x - (first[j] ?? 0)))
          values[i] = f(points[i] ?? [])
        }
      }
    }
  }
  const at = values.indexOf(Math.min(...values))
  return points[at] ?? start.slice()
}

/** The whole table, as the file holds it. */
export const fit = (onRow?: (row: number) => void): Float32Array => {
  const table = new Float32Array(SIZE * SIZE * 8)
  const fitted: Array<Float64Array> = []
  const lobe = new Lobe()
  for (let a = SIZE - 1; a >= 0; a--) {
    const roughness = a / (SIZE - 1)
    for (let t = 0; t < SIZE; t++) {
      const x = t / (SIZE - 1)
      const theta = Math.min(1.57, Math.acos(1 - x * x))
      const vx = Math.sin(theta)
      const vz = Math.cos(theta)
      const { norm, fresnel, direction } = moments(roughness, vx, vz)
      lobe.magnitude = norm
      let isotropic: boolean
      if (t === 0) {
        lobe.x.set([1, 0, 0])
        lobe.z.set([0, 0, 1])
        const above = fitted[(a + 1) * SIZE]
        lobe.m11 = above ? (above[0] ?? 1) : 1
        lobe.m22 = above ? (above[4] ?? 1) : 1
        lobe.m13 = 0
        isotropic = true
      } else {
        const [dx, dz] = direction
        lobe.x.set([dz, 0, -dx])
        lobe.z.set([dx, 0, dz])
        isotropic = false
      }
      lobe.update()
      const apply = ([m11 = 1, m22 = 1, m13 = 0]: ReadonlyArray<number>) => {
        lobe.m11 = Math.max(m11, 1e-7)
        lobe.m22 = isotropic ? lobe.m11 : Math.max(m22, 1e-7)
        lobe.m13 = isotropic ? 0 : m13
        lobe.update()
      }
      const best = simplex(
        (params) => {
          apply(params)
          return error(lobe, roughness, vx, vz)
        },
        [lobe.m11, lobe.m22, lobe.m13],
        0.05,
      )
      apply(best)
      fitted[a * SIZE + t] = lobe.m.slice()
      const inverse = lobe.inverse
      const middle = inverse[4] ?? 1
      const cell = (t * SIZE + a) * 8
      table[cell] = (inverse[0] ?? 0) / middle
      table[cell + 1] = (inverse[2] ?? 0) / middle
      table[cell + 2] = (inverse[6] ?? 0) / middle
      table[cell + 3] = (inverse[8] ?? 0) / middle
      table[cell + 4] = norm
      table[cell + 5] = fresnel
    }
    onRow?.(SIZE - 1 - a)
  }
  return table
}

const main = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.resolve(import.meta.dirname, "../packages/space/native/src/frame/area/ltc.bin")
  const started = performance.now()
  const table = fit((row) => {
    if (row % 8 === 7) console.log(`roughness ${SIZE - 1 - row}/${SIZE - 1} fitted`)
  })
  yield* fs.writeFile(file, new Uint8Array(table.buffer))
  yield* Console.log(
    `${path.relative(process.cwd(), file)}: ${SIZE}×${SIZE} cells in ${Math.round((performance.now() - started) / 1000)} s`,
  )
})

if (import.meta.main) BunRuntime.runMain(main.pipe(Effect.provide(BunServices.layer)))
