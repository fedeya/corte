import { Effect, Path, Predicate, Schema } from "effect"
import * as Pixels from "../pixels.ts"
import type { Exposures, Group, Mesh, Texture, Thing, World } from "../space.ts"
import * as M from "./space-math.ts"

// The adapter between Space and its renderer, a native addon that draws on the GPU with wgpu.
// TypeScript places the things, nested groups and all, works out the camera's matrices and the
// box the light's shadow map covers, and hands each frame over as a little JSON and a flat list
// of instances, a row of floats a thing. The addon ships in a package of its own a platform,
// such as corte-space-darwin-arm64, which corte lists as an optional dependency.

const NativeFunction = Schema.declare(Predicate.isFunction)
const decodeBinding = Schema.decodeUnknownEffect(Schema.Struct({ Renderer: NativeFunction }))
const decodeMethods = Schema.decodeUnknownEffect(Schema.Struct({
  addMesh: NativeFunction, addTexture: NativeFunction, render: NativeFunction, adapter: NativeFunction,
}))
const decodeBytes = Schema.decodeUnknownEffect(Schema.Uint8Array)

const describe = (cause: unknown) => cause instanceof Error ? cause.message : String(cause)

type Binding = Effect.Success<ReturnType<typeof open>>

const open = Effect.fnUntraced(function* (source: string) {
  const failed = (message: string) => (cause: unknown) => new Pixels.SourceFailed({ source, message, cause })
  const platform = `${process.platform}-${process.arch}`
  const href = yield* Effect.try({
    try: () => import.meta.resolve(`corte-space-${platform}/corte_space.node`),
    catch: failed(`3D draws on the GPU through corte-space-${platform}, which isn't installed: corte has no build of it for ${platform} yet, or it was installed without its optional dependencies`),
  })
  const path = yield* Path.Path
  const binary = yield* path.fromFileUrl(new URL(href)).pipe(Effect.mapError(failed(`The 3D renderer resolved to an invalid path: ${href}`)))
  const exports = yield* Effect.try({
    try: (): unknown => {
      const module: { exports: unknown } = { exports: {} }
      process.dlopen(module, binary)
      return module.exports
    },
    catch: failed(`Could not load the 3D renderer from corte-space-${platform}. Reinstall corte.`),
  })
  const { Renderer } = yield* decodeBinding(exports).pipe(Effect.mapError(failed("The 3D renderer isn't the one corte expects")))
  const methods = yield* decodeMethods(Renderer.prototype).pipe(Effect.mapError(failed("The 3D renderer isn't the one corte expects")))
  return { Renderer, methods }
})

// The addon is loaded once a process: a binary can't be opened twice.
let opened: Binding | undefined

const binding = (source: string) => opened === undefined
  ? open(source).pipe(Effect.tap((loaded) => Effect.sync(() => {
    opened = loaded
  })))
  : Effect.succeed(opened)

/** A mesh as the GPU reads it: twelve floats a vertex, interleaved. */
const interleave = (mesh: Mesh): Float32Array => {
  const count = mesh.positions.length / 3
  const out = new Float32Array(count * 12)
  for (let index = 0; index < count; index++) {
    const at = index * 12
    out[at] = mesh.positions[index * 3] ?? 0
    out[at + 1] = mesh.positions[index * 3 + 1] ?? 0
    out[at + 2] = mesh.positions[index * 3 + 2] ?? 0
    out[at + 3] = mesh.normals[index * 3] ?? 0
    out[at + 4] = mesh.normals[index * 3 + 1] ?? 0
    out[at + 5] = mesh.normals[index * 3 + 2] ?? 0
    out[at + 6] = mesh.uvs?.[index * 2] ?? 0
    out[at + 7] = mesh.uvs?.[index * 2 + 1] ?? 0
    out[at + 8] = mesh.colors?.[index * 3] ?? 1
    out[at + 9] = mesh.colors?.[index * 3 + 1] ?? 1
    out[at + 10] = mesh.colors?.[index * 3 + 2] ?? 1
  }
  return out
}

/** A mesh's box: its lowest and highest corner. */
const boundsOf = (mesh: Mesh) => {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (let index = 0; index < mesh.positions.length; index++) {
    const axis = index % 3
    const value = mesh.positions[index] ?? 0
    low[axis] = Math.min(low[axis] ?? 0, value)
    high[axis] = Math.max(high[axis] ?? 0, value)
  }
  return { low, high }
}

interface Staged {
  readonly index: number
  readonly textured: boolean
  readonly corners: ReadonlyArray<M.Vec>
}

// Flags in a thing's row.
const CASTS_SHADOW = 1
const MIRRORED = 2

interface Placed {
  readonly corners: ReadonlyArray<M.Vec>
  readonly casts: boolean
}

const flatten = (
  things: ReadonlyArray<Thing | Group>,
  parent: M.Affine,
  meshes: ReadonlyMap<string, Staged>,
  textures: ReadonlyMap<string, number>,
  rows: Array<number>,
  placed: Array<Placed>,
) => {
  for (const thing of things) {
    const matrix = M.compose(parent, M.affine(thing))
    if ("things" in thing) {
      flatten(thing.things, matrix, meshes, textures, rows, placed)
      continue
    }
    const mesh = meshes.get(thing.mesh)
    if (mesh === undefined) throw new Error(`No mesh is named "${thing.mesh}"; there are ${[...meshes.keys()].join(", ")}`)
    const texture = thing.texture === undefined ? -1 : textures.get(thing.texture)
    if (texture === undefined) {
      const names = [...textures.keys()]
      throw new Error(`No texture is named "${thing.texture}"; ${names.length === 0 ? "the source has none" : `there are ${names.join(", ")}`}`)
    }
    if (texture >= 0 && !mesh.textured) throw new Error(`The mesh "${thing.mesh}" has no texture coordinates to paint "${thing.texture}" by`)
    const { normal, mirrored } = M.normalsOf(matrix)
    const casts = thing.shadow !== false
    const m = (index: number) => matrix[index] ?? 0
    const n = (index: number) => normal[index] ?? 0
    const [r, g, b] = M.channels(thing.color)
    rows.push(
      mesh.index, texture, (casts ? CASTS_SHADOW : 0) | (mirrored ? MIRRORED : 0), 0,
      m(0), m(1), m(2), m(3), m(4), m(5), m(6), m(7), m(8), m(9), m(10), m(11),
      n(0), n(1), n(2), 0, n(3), n(4), n(5), 0, n(6), n(7), n(8), 0,
      r, g, b, 1,
    )
    placed.push({
      corners: mesh.corners.map(([x, y, z]): M.Vec => [
        m(0) * x + m(1) * y + m(2) * z + m(3), m(4) * x + m(5) * y + m(6) * z + m(7), m(8) * x + m(9) * y + m(10) * z + m(11),
      ]),
      casts,
    })
  }
}

/** A 4 by 4 matrix given row by row, column by column as WGSL reads it. */
const columns = (rows: ReadonlyArray<ReadonlyArray<number>>): ReadonlyArray<number> =>
  [0, 1, 2, 3].flatMap((column) => rows.map((row) => row[column] ?? 0))

const multiply = (a: ReadonlyArray<ReadonlyArray<number>>, b: ReadonlyArray<ReadonlyArray<number>>) =>
  a.map((row) => [0, 1, 2, 3].map((column) => row.reduce((sum, value, k) => sum + value * (b[k]?.[column] ?? 0), 0)))

/** Nothing nearer a perspective camera than this is drawn. */
const NEAR = 1e-3

/** A frame as the renderer reads it: its settings, and a row of floats a thing. */
const frame = (world: World, width: number, height: number, meshes: ReadonlyMap<string, Staged>, textures: ReadonlyMap<string, number>) => {
  const rows: Array<number> = []
  const placed: Array<Placed> = []
  flatten(world.things, M.identity, meshes, textures, rows, placed)
  const view = M.viewOf(world.camera)
  const { eye, right, up, forward } = view
  const viewRows = [
    [...right, -M.dot(right, eye)],
    [...up, -M.dot(up, eye)],
    [...forward, -M.dot(forward, eye)],
    [0, 0, 0, 1],
  ]
  const sx = 2 * view.scale * height / width
  const sy = 2 * view.scale
  let projection: ReadonlyArray<ReadonlyArray<number>>
  if (view.perspective) {
    // Depth reversed and endless: 1 at the near plane, toward 0 far away.
    projection = [[sx, 0, 0, 0], [0, sy, 0, 0], [0, 0, 0, NEAR], [0, 0, 1, 0]]
  } else {
    let [near, far] = [Infinity, -Infinity]
    for (const { corners } of placed) {
      for (const corner of corners) {
        const z = M.dot(M.subtract(corner, eye), forward)
        near = Math.min(near, z)
        far = Math.max(far, z)
      }
    }
    if (!Number.isFinite(near)) [near, far] = [-1, 1]
    near -= 1
    far += 1
    projection = [[sx, 0, 0, 0], [0, sy, 0, 0], [0, 0, -1 / (far - near), far / (far - near)], [0, 0, 0, 1]]
  }
  const light = world.light
  const toward = M.unit(light?.direction ?? [-1, 2, 1.5])
  const sky = light?.sky ?? "#FFFFFF"
  // The shadow map covers what casts shadows, square, and as deep as everything is from the light.
  let shadow: object | null = null
  if (light?.shadow !== undefined) {
    const softness = light.shadow.softness ?? 0.05
    const across = M.unit(M.cross(Math.abs(toward[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0], toward))
    const upward = M.cross(toward, across)
    let [left, right_, bottom, top, nearest, farthest] = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity]
    for (const { corners, casts } of placed) {
      for (const corner of corners) {
        const d = -M.dot(corner, toward)
        nearest = Math.min(nearest, d)
        farthest = Math.max(farthest, d)
        if (!casts) continue
        const [u, v] = [M.dot(corner, across), M.dot(corner, upward)]
        left = Math.min(left, u)
        right_ = Math.max(right_, u)
        bottom = Math.min(bottom, v)
        top = Math.max(top, v)
      }
    }
    if (Number.isFinite(left)) {
      const extent = Math.max(right_ - left, top - bottom, 1e-6)
      const full = extent + 2 * (extent * 0.02 + softness)
      const [cu, cv] = [(left + right_) / 2, (bottom + top) / 2]
      const size = Math.min(4096, Math.max(1024, 2 * Math.max(width, height)))
      const texel = full / size
      const margin = 0.01 * (farthest - nearest) + 1e-3
      const depth = farthest - nearest + 2 * margin
      const start = nearest - margin
      shadow = {
        viewProj: columns([
          [...across.map((value) => value * 2 / full), -cu * 2 / full],
          [...upward.map((value) => value * 2 / full), -cv * 2 / full],
          [...toward.map((value) => -value / depth), -start / depth],
          [0, 0, 0, 1],
        ]),
        texel,
        radius: Math.max(1, softness / texel),
        size,
        depth,
      }
    }
  }
  const focus = world.camera.focus
  const blur = focus === undefined ? 0 : focus.blur * height
  const settings = {
    samples: world.samples ?? 1,
    viewProj: columns(multiply(projection, viewRows)),
    view: columns(viewRows),
    projection: [sx, sy, view.perspective ? 1 : 0],
    light: {
      toward,
      ambient: light?.ambient ?? 0.3,
      sun: M.channels(light?.color ?? "#FFFFFF"),
      sky: M.channels(sky),
      ground: M.channels(light?.ground ?? sky),
    },
    shadow,
    fog: world.fog === undefined ? null : { color: M.channels(world.fog.color), near: world.fog.near, far: world.fog.far },
    occlusion: world.occlusion === undefined ? null : { radius: world.occlusion.radius, strength: world.occlusion.strength ?? 1 },
    focus: focus === undefined ? null : {
      distance: focus.distance ?? Math.max(1e-3, M.dot(M.subtract(world.camera.target ?? [0, 0, 0], eye), forward)),
      blur,
      widest: Math.min(blur * 3, height * 0.08),
    },
    background: world.background === undefined ? null : M.channels(world.background),
  }
  return { json: JSON.stringify(settings), rows: Float32Array.from(rows) }
}

/**
 * Gets a source's meshes and textures onto the GPU, and returns how it draws a world, or the
 * average of its exposures, into a canvas.
 */
export const stage = Effect.fnUntraced(function* (source: string, meshes: Readonly<Record<string, Mesh>>, textures: Readonly<Record<string, Texture>>) {
  const failed = (cause: unknown) => cause instanceof Pixels.SourceFailed ? cause : new Pixels.SourceFailed({ source, message: describe(cause), cause })
  const { Renderer, methods } = yield* binding(source)
  return yield* Effect.try({
    try: () => {
      const renderer: object = Reflect.construct(Renderer, [])
      const staged = new Map<string, Staged>()
      for (const [name, mesh] of Object.entries(meshes)) {
        const index: unknown = Reflect.apply(methods.addMesh, renderer, [interleave(mesh), mesh.triangles, mesh.doubleSided === true])
        if (typeof index !== "number") throw new Error(`The renderer didn't take the mesh "${name}"`)
        const { low, high } = boundsOf(mesh)
        const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((bits): M.Vec => [
          (bits & 1 ? high[0] : low[0]) ?? 0, (bits & 2 ? high[1] : low[1]) ?? 0, (bits & 4 ? high[2] : low[2]) ?? 0,
        ])
        staged.set(name, { index, textured: mesh.uvs !== undefined, corners })
      }
      const pictures = new Map<string, number>()
      for (const [name, texture] of Object.entries(textures)) {
        const index: unknown = Reflect.apply(methods.addTexture, renderer, [texture.width, texture.height, texture.rgba, texture.sampling === "pixelated"])
        if (typeof index !== "number") throw new Error(`The renderer didn't take the texture "${name}"`)
        pictures.set(name, index)
      }
      return (canvas: Pixels.Canvas, shot: World | Exposures): Effect.Effect<void, Pixels.SourceFailed> => Effect.gen(function* () {
        const worlds = "exposures" in shot ? shot.exposures : [shot]
        const frames = yield* Effect.try({
          try: () => worlds.map((world) => frame(world, canvas.width, canvas.height, staged, pictures)),
          catch: failed,
        })
        const drawn = yield* Effect.tryPromise({
          try: (): Promise<unknown> => Promise.resolve(Reflect.apply(methods.render, renderer, [
            canvas.width, canvas.height, frames.map(({ json }) => json), frames.map(({ rows }) => rows),
          ])),
          catch: failed,
        })
        const bytes = yield* decodeBytes(drawn).pipe(Effect.mapError(failed))
        canvas.rgba.set(bytes)
      })
    },
    catch: failed,
  })
})
