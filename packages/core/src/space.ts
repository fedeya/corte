import { Schema } from "effect"
import * as Pixels from "./pixels.ts"
import { Color } from "./scene.ts"

// 3D as a source of pixels: meshes made in TypeScript, a world of them described per frame as
// data, and a rasterizer with a depth buffer that draws it into a canvas, light and all. It runs
// in TypeScript on any machine, needs no GPU, and draws the same frame the same way every time.
// Inside a layer it's drawn at the layer's resolution, and the layer's filters apply to it.

// Meshes: vertex positions and normals, three numbers each, and three vertex indices a triangle,
// wound counterclockwise seen from outside.

/** A triangle mesh, centered on its own origin unless it says otherwise. */
export interface Mesh {
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly triangles: Uint32Array
}

type Vec3 = readonly [number, number, number]

const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const normalize = (a: Vec3): Vec3 => {
  const length = Math.hypot(a[0], a[1], a[2])
  return length === 0 ? [0, 0, 0] : [a[0] / length, a[1] / length, a[2] / length]
}

/** Builds a mesh face by face; each face's triangles are turned to face along its `outward` normal. */
const builder = () => {
  const positions: Array<number> = []
  const normals: Array<number> = []
  const triangles: Array<number> = []
  const vertex = (point: Vec3, normal: Vec3) => {
    positions.push(...point)
    normals.push(...normal)
    return positions.length / 3 - 1
  }
  const point = (index: number): Vec3 => [positions[index * 3] ?? 0, positions[index * 3 + 1] ?? 0, positions[index * 3 + 2] ?? 0]
  const triangle = (a: number, b: number, c: number, outward?: Vec3) => {
    const facing = cross(subtract(point(b), point(a)), subtract(point(c), point(a)))
    if (outward !== undefined && dot(facing, outward) < 0) triangles.push(a, c, b)
    else triangles.push(a, b, c)
  }
  const build = (): Mesh => ({ positions: Float32Array.from(positions), normals: Float32Array.from(normals), triangles: Uint32Array.from(triangles) })
  return { vertex, point, triangle, build, positions, normals, triangles }
}

/** A box, `width` across x, `height` up y and `depth` along z, its faces flat. */
export const box = ({ width = 1, height = 1, depth = 1 }: {
  readonly width?: number
  readonly height?: number
  readonly depth?: number
} = {}): Mesh => {
  const mesh = builder()
  const [x, y, z] = [width / 2, height / 2, depth / 2]
  const faces: ReadonlyArray<readonly [Vec3, ReadonlyArray<Vec3>]> = [
    [[1, 0, 0], [[x, -y, -z], [x, y, -z], [x, y, z], [x, -y, z]]],
    [[-1, 0, 0], [[-x, -y, -z], [-x, -y, z], [-x, y, z], [-x, y, -z]]],
    [[0, 1, 0], [[-x, y, -z], [-x, y, z], [x, y, z], [x, y, -z]]],
    [[0, -1, 0], [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]]],
    [[0, 0, 1], [[-x, -y, z], [x, -y, z], [x, y, z], [-x, y, z]]],
    [[0, 0, -1], [[-x, -y, -z], [-x, y, -z], [x, y, -z], [x, -y, -z]]],
  ]
  for (const [normal, corners] of faces) {
    const [a = 0, b = 0, c = 0, d = 0] = corners.map((corner) => mesh.vertex(corner, normal))
    mesh.triangle(a, b, c, normal)
    mesh.triangle(a, c, d, normal)
  }
  return mesh.build()
}

/**
 * A solid of revolution: `profile` is its outline as `[radius, height]` points from bottom to top,
 * turned around the y axis in `segments` steps, smooth all round. Start and end at radius 0 to
 * close it; repeat a point to keep a sharp edge there, as the rim of a cup has. Chess pieces,
 * vases, bottles, columns.
 */
export const lathe = ({ profile, segments = 32 }: {
  readonly profile: ReadonlyArray<readonly [number, number]>
  readonly segments?: number
}): Mesh => {
  const mesh = builder()
  const rings = profile.map(([radius, height]) => Array.from({ length: segments }, (_, step) => {
    const angle = (step / segments) * Math.PI * 2
    return mesh.vertex([radius * Math.cos(angle), height, radius * Math.sin(angle)], [0, 0, 0])
  }))
  // Normals: the sum of the faces around each vertex, so the surface shades smooth.
  const normals = mesh.normals
  const face = (a: number, b: number, c: number) => {
    mesh.triangle(a, b, c)
    const facing = cross(subtract(mesh.point(b), mesh.point(a)), subtract(mesh.point(c), mesh.point(a)))
    for (const index of [a, b, c]) {
      for (let axis = 0; axis < 3; axis++) normals[index * 3 + axis] = (normals[index * 3 + axis] ?? 0) + (facing[axis] ?? 0)
    }
  }
  for (let ring = 0; ring + 1 < rings.length; ring++) {
    const lower = rings[ring] ?? []
    const upper = rings[ring + 1] ?? []
    for (let step = 0; step < segments; step++) {
      const next = (step + 1) % segments
      const [a = 0, b = 0, c = 0, d = 0] = [lower[step], lower[next], upper[step], upper[next]]
      face(a, c, b)
      face(b, c, d)
    }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const [x = 0, y = 0, z = 0] = normalize([normals[index] ?? 0, normals[index + 1] ?? 0, normals[index + 2] ?? 0])
    normals[index] = x
    normals[index + 1] = y
    normals[index + 2] = z
  }
  return mesh.build()
}

/** A sphere of `radius`, centered on its origin. */
export const sphere = ({ radius = 0.5, segments = 32, rings = 16 }: {
  readonly radius?: number
  readonly segments?: number
  readonly rings?: number
} = {}): Mesh => lathe({
  segments,
  profile: Array.from({ length: rings + 1 }, (_, ring) => {
    const angle = (ring / rings) * Math.PI
    return [radius * Math.sin(angle), -radius * Math.cos(angle)] as const
  }),
})

/** A cylinder of `radius` and `height`, centered on its origin, with sharp rims. */
export const cylinder = ({ radius = 0.5, height = 1, segments = 32 }: {
  readonly radius?: number
  readonly height?: number
  readonly segments?: number
} = {}): Mesh => lathe({
  segments,
  profile: [[0, -height / 2], [radius, -height / 2], [radius, -height / 2], [radius, height / 2], [radius, height / 2], [0, height / 2]],
})

/** The triangles of a simple polygon, counterclockwise, by clipping its ears one at a time. */
const triangulate = (shape: ReadonlyArray<readonly [number, number]>): ReadonlyArray<readonly [number, number, number]> => {
  const at = (index: number) => shape[index] ?? [0, 0]
  const area = (a: number, b: number, c: number) => {
    const [ax, ay] = at(a)
    const [bx, by] = at(b)
    const [cx, cy] = at(c)
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  }
  const inside = (point: number, a: number, b: number, c: number) =>
    area(a, b, point) >= 0 && area(b, c, point) >= 0 && area(c, a, point) >= 0
  const remaining = shape.map((_, index) => index)
  const result: Array<readonly [number, number, number]> = []
  let guard = remaining.length * remaining.length
  while (remaining.length > 3 && guard-- > 0) {
    for (let index = 0; index < remaining.length; index++) {
      const a = remaining[(index + remaining.length - 1) % remaining.length] ?? 0
      const b = remaining[index] ?? 0
      const c = remaining[(index + 1) % remaining.length] ?? 0
      if (area(a, b, c) <= 0) continue
      if (remaining.some((other) => other !== a && other !== b && other !== c && inside(other, a, b, c))) continue
      result.push([a, b, c])
      remaining.splice(index, 1)
      break
    }
  }
  const [a = 0, b = 0, c = 0] = remaining
  if (remaining.length === 3) result.push([a, b, c])
  return result
}

/**
 * A flat shape made solid: `shape` is a simple polygon in the x-y plane, as `[x, y]` points,
 * pushed `depth` along z and centered there. Arrows, logos, a slab cut to any outline.
 */
export const extrude = ({ shape, depth = 0.2 }: {
  readonly shape: ReadonlyArray<readonly [number, number]>
  readonly depth?: number
}): Mesh => {
  // Counterclockwise, whichever way it was drawn.
  const signed = shape.reduce((sum, [x, y], index) => {
    const [nx, ny] = shape[(index + 1) % shape.length] ?? [0, 0]
    return sum + x * ny - nx * y
  }, 0)
  const outline = signed < 0 ? [...shape].reverse() : shape
  const mesh = builder()
  const half = depth / 2
  for (const [z, normal] of [[half, [0, 0, 1]], [-half, [0, 0, -1]]] as const) {
    const indices = outline.map(([x, y]) => mesh.vertex([x, y, z], normal))
    for (const [a, b, c] of triangulate(outline)) mesh.triangle(indices[a] ?? 0, indices[b] ?? 0, indices[c] ?? 0, normal)
  }
  outline.forEach(([x, y], index) => {
    const [nx, ny] = outline[(index + 1) % outline.length] ?? [0, 0]
    const normal = normalize([ny - y, -(nx - x), 0])
    const a = mesh.vertex([x, y, half], normal)
    const b = mesh.vertex([nx, ny, half], normal)
    const c = mesh.vertex([nx, ny, -half], normal)
    const d = mesh.vertex([x, y, -half], normal)
    mesh.triangle(a, b, c, normal)
    mesh.triangle(a, c, d, normal)
  })
  return mesh.build()
}

// The world: a camera, a light and the things in it, as data a frame holds.

const Vector = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const Positive = Schema.Finite.check(Schema.isGreaterThan(0))
const Share = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

/**
 * Where the camera is, what it looks at, and how it projects: `orthographic`, showing `height`
 * world units from the bottom of the picture to the top, so far things are as big as near ones,
 * or `perspective`, with a vertical field of view of `fov` degrees.
 */
export const Camera = Schema.Struct({
  position: Vector,
  /** What it looks at: the origin by default. */
  target: Schema.optionalKey(Vector),
  /** Which way is up in the picture: +y by default. */
  up: Schema.optionalKey(Vector),
  projection: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("orthographic"), height: Positive }),
    Schema.Struct({ kind: Schema.Literal("perspective"), fov: Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: 179 })) }),
  ]),
})
export type Camera = typeof Camera.Type

/** Light from one direction, the way the sun's comes, plus `ambient` light from everywhere. */
export const Light = Schema.Struct({
  /** Where the light comes from, as a direction from the world toward it. */
  direction: Vector,
  /** The share of light every surface gets whichever way it faces: 0.3 by default. */
  ambient: Schema.optionalKey(Share),
})
export type Light = typeof Light.Type

/** One thing in the world: a mesh by name, placed, turned, sized and colored. */
export const Thing = Schema.Struct({
  mesh: Schema.NonEmptyString,
  position: Schema.optionalKey(Vector),
  /** Turns in degrees around x, then y, then z. */
  rotation: Schema.optionalKey(Vector),
  /** One factor for every axis, or one each. */
  scale: Schema.optionalKey(Schema.Union([Schema.Finite, Vector])),
  color: Color,
})
export type Thing = typeof Thing.Type

/** What a 3D source draws each frame. */
export const World = Schema.Struct({
  camera: Camera,
  light: Schema.optionalKey(Light),
  things: Schema.Array(Thing),
  /** Paints what no thing covers; clear by default. */
  background: Schema.optionalKey(Color),
  /** Draws each pixel from this many samples a side and averages them, for smooth edges: 1 by default. */
  samples: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))),
})
export type World = typeof World.Type

// The camera's view: where it is, which way is right, up and forward, and how it projects.

interface View {
  readonly eye: Vec3
  readonly right: Vec3
  readonly up: Vec3
  readonly forward: Vec3
  readonly perspective: boolean
  /** Pixels a world unit (orthographic), or the focal length in pixels (perspective), per pixel of height. */
  readonly scale: number
}

const viewOf = (camera: Camera): View => {
  const eye = camera.position
  const forward = normalize(subtract(camera.target ?? [0, 0, 0], eye))
  const wanted = camera.up ?? [0, 1, 0]
  // Looking straight along `up` leaves no right: take another up.
  const across = cross(forward, wanted)
  const right = normalize(Math.hypot(...across) < 1e-9 ? cross(forward, [0, 0, -1]) : across)
  const up = cross(right, forward)
  return camera.projection.kind === "orthographic"
    ? { eye, right, up, forward, perspective: false, scale: 1 / camera.projection.height }
    : { eye, right, up, forward, perspective: true, scale: 0.5 / Math.tan((camera.projection.fov * Math.PI / 180) / 2) }
}

/**
 * Where a point of the world lands in a box the world is drawn in: its x and y in the box's own
 * coordinates, and its depth, the distance in front of the camera. Nothing for a point behind a
 * perspective camera. Labels, captions and 2D shapes follow 3D things with it.
 */
export const project = (camera: Camera, box: {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}, point: readonly [number, number, number]): { readonly x: number; readonly y: number; readonly depth: number } | undefined => {
  const view = viewOf(camera)
  const relative = subtract(point, view.eye)
  const [vx, vy, vz] = [dot(relative, view.right), dot(relative, view.up), dot(relative, view.forward)]
  if (view.perspective && vz <= 1e-6) return undefined
  const factor = view.perspective ? view.scale * box.height / vz : view.scale * box.height
  return { x: box.x + box.width / 2 + vx * factor, y: box.y + box.height / 2 - vy * factor, depth: vz }
}

const channels = (color: string): Vec3 => [
  Number.parseInt(color.slice(1, 3), 16) / 255,
  Number.parseInt(color.slice(3, 5), 16) / 255,
  Number.parseInt(color.slice(5, 7), 16) / 255,
]

const radians = (degrees: number) => degrees * Math.PI / 180

/** A thing's map from its mesh to the world: scaled, turned around x, y, then z, and moved. */
const placement = (thing: Thing) => {
  const [sx, sy, sz] = typeof thing.scale === "number" ? [thing.scale, thing.scale, thing.scale] : thing.scale ?? [1, 1, 1]
  const [rx, ry, rz] = (thing.rotation ?? [0, 0, 0]).map(radians)
  const [cx, sxr] = [Math.cos(rx ?? 0), Math.sin(rx ?? 0)]
  const [cy, syr] = [Math.cos(ry ?? 0), Math.sin(ry ?? 0)]
  const [cz, szr] = [Math.cos(rz ?? 0), Math.sin(rz ?? 0)]
  // Rz · Ry · Rx, row by row.
  const turn = [
    cz * cy, cz * syr * sxr - szr * cx, cz * syr * cx + szr * sxr,
    szr * cy, szr * syr * sxr + cz * cx, szr * syr * cx - cz * sxr,
    -syr, cy * sxr, cy * cx,
  ]
  const [px, py, pz] = thing.position ?? [0, 0, 0]
  const row = (index: number) => turn[index] ?? 0
  return {
    point: (x: number, y: number, z: number): Vec3 => {
      const [ax, ay, az] = [x * sx, y * sy, z * sz]
      return [row(0) * ax + row(1) * ay + row(2) * az + px, row(3) * ax + row(4) * ay + row(5) * az + py, row(6) * ax + row(7) * ay + row(8) * az + pz]
    },
    // Normals take the inverse of the scale, so a squashed sphere still shades right.
    normal: (x: number, y: number, z: number): Vec3 => {
      const [ax, ay, az] = [sx === 0 ? 0 : x / sx, sy === 0 ? 0 : y / sy, sz === 0 ? 0 : z / sz]
      return normalize([row(0) * ax + row(1) * ay + row(2) * az, row(3) * ax + row(4) * ay + row(5) * az, row(6) * ax + row(7) * ay + row(8) * az])
    },
  }
}

/** Draws a world into a canvas: every thing's triangles, nearest in front, lit per pixel. */
const draw = (canvas: Pixels.Canvas, world: World, meshes: Readonly<Record<string, Mesh>>) => {
  const samples = world.samples ?? 1
  const width = canvas.width * samples
  const height = canvas.height * samples
  const view = viewOf(world.camera)
  const light = normalize(world.light?.direction ?? [-1, 2, 1.5])
  const ambient = world.light?.ambient ?? 0.3
  const depth = new Float32Array(width * height).fill(Number.POSITIVE_INFINITY)
  const color = new Float32Array(width * height * 3)
  const factor = view.scale * height
  for (const thing of world.things) {
    const mesh = meshes[thing.mesh]
    if (mesh === undefined) throw new Error(`No mesh is named "${thing.mesh}"; there are ${Object.keys(meshes).join(", ")}`)
    const place = placement(thing)
    const tint = channels(thing.color)
    const count = mesh.positions.length / 3
    const worldPoints = new Float32Array(count * 3)
    const screen = new Float32Array(count * 3)
    const normals = new Float32Array(count * 3)
    for (let index = 0; index < count; index++) {
      const p = place.point(mesh.positions[index * 3] ?? 0, mesh.positions[index * 3 + 1] ?? 0, mesh.positions[index * 3 + 2] ?? 0)
      const n = place.normal(mesh.normals[index * 3] ?? 0, mesh.normals[index * 3 + 1] ?? 0, mesh.normals[index * 3 + 2] ?? 0)
      worldPoints.set(p, index * 3)
      normals.set(n, index * 3)
      const relative = subtract(p, view.eye)
      const [vx, vy, vz] = [dot(relative, view.right), dot(relative, view.up), dot(relative, view.forward)]
      const scale = view.perspective ? (vz > 1e-6 ? factor / vz : Number.NaN) : factor
      screen[index * 3] = width / 2 + vx * scale
      screen[index * 3 + 1] = height / 2 - vy * scale
      screen[index * 3 + 2] = vz
    }
    const at = (array: Float32Array, index: number, axis: number) => array[index * 3 + axis] ?? 0
    for (let triangle = 0; triangle < mesh.triangles.length; triangle += 3) {
      const i0 = mesh.triangles[triangle] ?? 0
      const i1 = mesh.triangles[triangle + 1] ?? 0
      const i2 = mesh.triangles[triangle + 2] ?? 0
      const [x0, y0, z0] = [at(screen, i0, 0), at(screen, i0, 1), at(screen, i0, 2)]
      const [x1, y1, z1] = [at(screen, i1, 0), at(screen, i1, 1), at(screen, i1, 2)]
      const [x2, y2, z2] = [at(screen, i2, 0), at(screen, i2, 1), at(screen, i2, 2)]
      if (!Number.isFinite(x0 + x1 + x2)) continue
      // Faces turned away from the camera are behind the ones turned toward it: skip them.
      const w0: Vec3 = [at(worldPoints, i0, 0), at(worldPoints, i0, 1), at(worldPoints, i0, 2)]
      const facing = cross(subtract([at(worldPoints, i1, 0), at(worldPoints, i1, 1), at(worldPoints, i1, 2)], w0),
        subtract([at(worldPoints, i2, 0), at(worldPoints, i2, 1), at(worldPoints, i2, 2)], w0))
      const toward = view.perspective ? subtract(view.eye, w0) : [-view.forward[0], -view.forward[1], -view.forward[2]] as const
      if (dot(facing, toward) <= 0) continue
      const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)
      if (area === 0) continue
      const left = Math.max(0, Math.floor(Math.min(x0, x1, x2)))
      const right = Math.min(width - 1, Math.ceil(Math.max(x0, x1, x2)))
      const top = Math.max(0, Math.floor(Math.min(y0, y1, y2)))
      const bottom = Math.min(height - 1, Math.ceil(Math.max(y0, y1, y2)))
      // Perspective interpolates by the reciprocal of depth; orthographic, straight.
      const [q0, q1, q2] = view.perspective ? [1 / z0, 1 / z1, 1 / z2] : [1, 1, 1]
      for (let y = top; y <= bottom; y++) {
        const py = y + 0.5
        for (let x = left; x <= right; x++) {
          const px = x + 0.5
          const b0 = ((x1 - px) * (y2 - py) - (y1 - py) * (x2 - px)) / area
          const b1 = ((x2 - px) * (y0 - py) - (y2 - py) * (x0 - px)) / area
          const b2 = 1 - b0 - b1
          if (b0 < 0 || b1 < 0 || b2 < 0) continue
          const weight = b0 * q0 + b1 * q1 + b2 * q2
          const z = view.perspective ? 1 / weight : b0 * z0 + b1 * z1 + b2 * z2
          const pixel = y * width + x
          if (z >= (depth[pixel] ?? Number.POSITIVE_INFINITY) || z <= 0 && view.perspective) continue
          depth[pixel] = z
          const [c0, c1, c2] = [b0 * q0 / weight, b1 * q1 / weight, b2 * q2 / weight]
          const normal = normalize([
            c0 * at(normals, i0, 0) + c1 * at(normals, i1, 0) + c2 * at(normals, i2, 0),
            c0 * at(normals, i0, 1) + c1 * at(normals, i1, 1) + c2 * at(normals, i2, 1),
            c0 * at(normals, i0, 2) + c1 * at(normals, i1, 2) + c2 * at(normals, i2, 2),
          ])
          const shade = ambient + (1 - ambient) * Math.max(0, dot(normal, light))
          color[pixel * 3] = tint[0] * shade
          color[pixel * 3 + 1] = tint[1] * shade
          color[pixel * 3 + 2] = tint[2] * shade
        }
      }
    }
  }
  // Averages each pixel's samples, and the share of them a thing covers is its alpha.
  const background = world.background === undefined ? undefined : channels(world.background)
  const area = samples * samples
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      let [r, g, b, covered] = [0, 0, 0, 0]
      for (let dy = 0; dy < samples; dy++) {
        for (let dx = 0; dx < samples; dx++) {
          const pixel = (y * samples + dy) * width + x * samples + dx
          if ((depth[pixel] ?? Number.POSITIVE_INFINITY) === Number.POSITIVE_INFINITY) {
            if (background === undefined) continue
            r += background[0]
            g += background[1]
            b += background[2]
          } else {
            r += color[pixel * 3] ?? 0
            g += color[pixel * 3 + 1] ?? 0
            b += color[pixel * 3 + 2] ?? 0
          }
          covered++
        }
      }
      if (covered === 0) continue
      const out = (y * canvas.width + x) * 4
      canvas.rgba[out] = Math.round(255 * Math.min(1, r / covered))
      canvas.rgba[out + 1] = Math.round(255 * Math.min(1, g / covered))
      canvas.rgba[out + 2] = Math.round(255 * Math.min(1, b / covered))
      canvas.rgba[out + 3] = Math.round(255 * covered / area)
    }
  }
}

/**
 * A source of pixels that draws a 3D world of these meshes, by name: declare it in the
 * composition's `assets.sources` and show a world with `h.pixels.paint(source.paint(world, box))`.
 *
 * ```ts
 * const Table = Space.source("table", { meshes: { top: Space.box({ width: 4, height: 0.2, depth: 4 }), ball: Space.sphere() } })
 * h.pixels.paint(Table.paint({ camera, things: [{ mesh: "top", color: "#C9B79C" }] }, { x: 0, y: 0, width: 1920, height: 1080 }))
 * ```
 */
export const source = (name: string, { meshes }: { readonly meshes: Readonly<Record<string, Mesh>> }): Pixels.Source<World> =>
  Pixels.source(name, { params: World, draw: (canvas, world) => draw(canvas, world, meshes) })
