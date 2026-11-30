import { Effect, Path, Predicate, Schema } from "effect"
import * as Pixels from "../pixels.ts"
import type { Exposures, Group, Mesh, Texture, Thing, World } from "../space.ts"
import * as M from "./space-math.ts"
import { pose } from "./space-skin.ts"

// The adapter between Space and its renderer, a native addon that draws on the GPU with wgpu.
// TypeScript places the things, nested groups and all, poses their skeletons, works out the
// camera's matrices and the boxes the lights' shadow maps cover, and hands each frame over as a
// little JSON, a flat list of instances, a row of floats a thing, and the joints of their skins.
// The addon ships in a package of its own a platform, such as corte-space-darwin-arm64, which
// corte lists as an optional dependency.

const NativeFunction = Schema.declare(Predicate.isFunction)
const decodeBinding = Schema.decodeUnknownEffect(Schema.Struct({ Renderer: NativeFunction, textMesh: NativeFunction }))
const decodeMethods = Schema.decodeUnknownEffect(Schema.Struct({
  addMesh: NativeFunction, addTexture: NativeFunction, render: NativeFunction, adapter: NativeFunction,
}))
const decodeBytes = Schema.decodeUnknownEffect(Schema.Uint8Array)
const decodeText = Schema.decodeUnknownEffect(Schema.Struct({
  positions: Schema.instanceOf(Float32Array),
  normals: Schema.instanceOf(Float32Array),
  uvs: Schema.instanceOf(Float32Array),
  triangles: Schema.instanceOf(Uint32Array),
}))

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
  const { Renderer, textMesh } = yield* decodeBinding(exports).pipe(Effect.mapError(failed("The 3D renderer isn't the one corte expects")))
  const methods = yield* decodeMethods(Renderer.prototype).pipe(Effect.mapError(failed("The 3D renderer isn't the one corte expects")))
  return { Renderer, textMesh, methods }
})

// The addon is loaded once a process: a binary can't be opened twice.
let opened: Binding | undefined

const binding = (source: string) => opened === undefined
  ? open(source).pipe(Effect.tap((loaded) => Effect.sync(() => {
    opened = loaded
  })))
  : Effect.succeed(opened)

/** `text`'s outlines in a font, made solid by the renderer's own tessellator. */
export const textMesh = Effect.fnUntraced(function* (source: string, font: Uint8Array, text: string, depth: number, spacing: number) {
  const { textMesh: make } = yield* binding(source)
  const made = yield* Effect.try({
    try: (): unknown => Reflect.apply(make, undefined, [font, text, depth, 0.002, spacing]),
    catch: (cause) => new Pixels.SourceFailed({ source, message: describe(cause), cause }),
  })
  const { positions, normals, uvs, triangles } = yield* decodeText(made).pipe(Effect.mapError((cause) =>
    new Pixels.SourceFailed({ source, message: "The renderer's text isn't a mesh", cause })))
  const mesh: Mesh = { positions, normals, uvs, triangles }
  return mesh
})

/** A mesh as the GPU reads it: twenty floats a vertex, interleaved, with its joints and weights. */
const interleave = (mesh: Mesh): Float32Array => {
  const count = mesh.positions.length / 3
  const out = new Float32Array(count * 20)
  const skin = mesh.skin
  for (let index = 0; index < count; index++) {
    const at = index * 20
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
    for (let k = 0; k < 4; k++) {
      out[at + 12 + k] = skin?.joints[index * 4 + k] ?? 0
      out[at + 16 + k] = skin?.weights[index * 4 + k] ?? 0
    }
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
  // A skinned mesh moves beyond where it was bound: half again as much room round it.
  if (mesh.skin !== undefined) {
    for (let axis = 0; axis < 3; axis++) {
      const [lo = 0, hi = 0] = [low[axis], high[axis]]
      const pad = (hi - lo) * 0.5
      low[axis] = lo - pad
      high[axis] = hi + pad
    }
  }
  return { low, high }
}

interface Staged {
  readonly index: number
  readonly mesh: Mesh
  readonly corners: ReadonlyArray<M.Vec>
  /** The texture of its own, from its file, that it's painted with when a thing names none. */
  readonly texture: number
}

// Flags in a thing's row.
const CASTS_SHADOW = 1
const MIRRORED = 2
const CLEAR = 4

interface Placed {
  readonly corners: ReadonlyArray<M.Vec>
  readonly casts: boolean
  readonly row: ReadonlyArray<number>
  readonly clear: boolean
  readonly center: M.Vec
}

interface Frame {
  readonly placed: Array<Placed>
  readonly palette: Array<number>
}

const flatten = (
  things: ReadonlyArray<Thing | Group>,
  parent: M.Affine,
  meshes: ReadonlyMap<string, Staged>,
  textures: ReadonlyMap<string, number>,
  frame: Frame,
) => {
  for (const thing of things) {
    const placement = M.compose(parent, M.affine(thing))
    if ("things" in thing) {
      flatten(thing.things, placement, meshes, textures, frame)
      continue
    }
    const staged = meshes.get(thing.mesh)
    if (staged === undefined) throw new Error(`No mesh is named "${thing.mesh}"; there are ${[...meshes.keys()].join(", ")}`)
    const { mesh } = staged
    const texture = thing.texture === undefined ? staged.texture : textures.get(thing.texture)
    if (texture === undefined) {
      const names = [...textures.keys()]
      throw new Error(`No texture is named "${thing.texture}"; ${names.length === 0 ? "the source has none" : `there are ${names.join(", ")}`}`)
    }
    if (texture >= 0 && mesh.uvs === undefined) throw new Error(`The mesh "${thing.mesh}" has no texture coordinates to paint "${thing.texture}" by`)
    // A skinned mesh is bent by its joints first, then placed where `fit` put it, then where the thing is.
    const matrix = mesh.placed === undefined ? placement : M.compose(placement, mesh.placed)
    let skinBase = 0
    if (mesh.skin !== undefined) {
      const clip = thing.animation === undefined ? undefined : mesh.skin.clips[thing.animation.clip]
      if (thing.animation !== undefined && clip === undefined) {
        throw new Error(`The mesh "${thing.mesh}" has no clip "${thing.animation.clip}"; it has ${Object.keys(mesh.skin.clips).join(", ") || "none"}`)
      }
      skinBase = frame.palette.length / 16
      for (const value of pose(mesh.skin, clip, thing.animation?.time ?? 0)) frame.palette.push(value)
    } else if (thing.animation !== undefined) {
      throw new Error(`The mesh "${thing.mesh}" has no skin to play "${thing.animation.clip}" on`)
    }
    const { normal, mirrored } = M.normalsOf(matrix)
    const material = thing.material
    const opacity = material?.opacity ?? 1
    const clear = opacity < 1
    const shiny = material !== undefined && (material.roughness !== undefined || material.metalness !== undefined || clear)
    const casts = thing.shadow ?? opacity >= 0.5
    const m = (index: number) => matrix[index] ?? 0
    const n = (index: number) => normal[index] ?? 0
    const [r, g, b] = M.channels(thing.color)
    const corners = staged.corners.map(([x, y, z]): M.Vec => [
      m(0) * x + m(1) * y + m(2) * z + m(3), m(4) * x + m(5) * y + m(6) * z + m(7), m(8) * x + m(9) * y + m(10) * z + m(11),
    ])
    const center = corners.reduce<M.Vec>((sum, [x, y, z]) => [sum[0] + x / 8, sum[1] + y / 8, sum[2] + z / 8], [0, 0, 0])
    frame.placed.push({
      row: [
        staged.index, texture, (casts ? CASTS_SHADOW : 0) | (mirrored ? MIRRORED : 0) | (clear ? CLEAR : 0), 0,
        m(0), m(1), m(2), m(3), m(4), m(5), m(6), m(7), m(8), m(9), m(10), m(11),
        n(0), n(1), n(2), 0, n(3), n(4), n(5), 0, n(6), n(7), n(8), 0,
        r, g, b, opacity,
        shiny ? material.roughness ?? 0.5 : 1, material?.metalness ?? 0, material?.emission ?? 0, material?.toon ?? 0,
        skinBase, mesh.skin === undefined ? 0 : 1, shiny ? 1 : 0, material?.unlit === true ? 1 : 0,
      ],
      corners,
      casts,
      clear,
      center,
    })
  }
}

/** A 4 by 4 matrix given row by row, column by column as WGSL reads it. */
const columns = (rows: ReadonlyArray<ReadonlyArray<number>>): ReadonlyArray<number> =>
  [0, 1, 2, 3].flatMap((column) => rows.map((row) => row[column] ?? 0))

const multiply = (a: ReadonlyArray<ReadonlyArray<number>>, b: ReadonlyArray<ReadonlyArray<number>>) =>
  a.map((row) => [0, 1, 2, 3].map((column) => row.reduce((sum, value, k) => sum + value * (b[k]?.[column] ?? 0), 0)))

/** Rows of a matrix that looks from `eye` along `forward`, with `right` and `up`. */
const looking = (eye: M.Vec, right: M.Vec, up: M.Vec, forward: M.Vec) => [
  [...right, -M.dot(right, eye)],
  [...up, -M.dot(up, eye)],
  [...forward, -M.dot(forward, eye)],
  [0, 0, 0, 1],
]

/** A camera's right and up for looking along `forward`. */
const basis = (forward: M.Vec) => {
  const right = M.unit(M.cross(forward, Math.abs(forward[1]) < 0.99 ? [0, 1, 0] : [0, 0, -1]))
  return { right, up: M.cross(right, forward) }
}

/** Nothing nearer a perspective camera than this is drawn. */
const NEAR = 1e-3

/** A frame as the renderer reads it: its settings, a row of floats a thing, and its joints. */
const frameOf = (world: World, width: number, height: number, meshes: ReadonlyMap<string, Staged>, textures: ReadonlyMap<string, number>) => {
  const frame: Frame = { placed: [], palette: [] }
  flatten(world.things, M.identity, meshes, textures, frame)
  const { placed } = frame
  const view = M.viewOf(world.camera)
  const { eye, right, up, forward } = view
  const viewRows = looking(eye, right, up, forward)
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
  // The sun's shadow map covers what casts shadows, square, and as deep as everything is from the light.
  let shadow: object | null = null
  if (light?.shadow !== undefined) {
    const softness = light.shadow.softness ?? 0.05
    const across = M.unit(M.cross(Math.abs(toward[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0], toward))
    const upward = M.cross(toward, across)
    let [left, rightmost, bottom, top, nearest, farthest] = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity]
    for (const { corners, casts } of placed) {
      for (const corner of corners) {
        const d = -M.dot(corner, toward)
        nearest = Math.min(nearest, d)
        farthest = Math.max(farthest, d)
        if (!casts) continue
        const [u, v] = [M.dot(corner, across), M.dot(corner, upward)]
        left = Math.min(left, u)
        rightmost = Math.max(rightmost, u)
        bottom = Math.min(bottom, v)
        top = Math.max(top, v)
      }
    }
    if (Number.isFinite(left)) {
      const extent = Math.max(rightmost - left, top - bottom, 1e-6)
      const full = extent + 2 * (extent * 0.02 + softness)
      const [cu, cv] = [(left + rightmost) / 2, (bottom + top) / 2]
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
  // Lamps: a spot's shadow map looks from it along its cone, a square as wide as the cone.
  const lights = (world.lights ?? []).map((lamp) => {
    const color = M.channels(lamp.color).map((channel) => channel * (lamp.intensity ?? 1))
    if (lamp.kind === "point") {
      return { spot: false, position: lamp.position, direction: [0, -1, 0], color, range: lamp.range, cosOuter: -1, cosInner: -1, shadow: null }
    }
    const direction = M.unit(M.subtract(lamp.target ?? [0, 0, 0], lamp.position))
    const half = lamp.angle * Math.PI / 360
    const softness = lamp.softness ?? 0.2
    let matrix: ReadonlyArray<number> | null = null
    if (lamp.shadow === true) {
      const { right: r, up: u } = basis(direction)
      const scale = 1 / Math.tan(Math.min(half * 1.05, Math.PI / 2 - 0.01))
      const [n, f] = [0.05, lamp.range]
      matrix = columns(multiply([[scale, 0, 0, 0], [0, scale, 0, 0], [0, 0, f / (f - n), -f * n / (f - n)], [0, 0, 1, 0]], looking(lamp.position, r, u, direction)))
    }
    return {
      spot: true, position: lamp.position, direction, color, range: lamp.range,
      cosOuter: Math.cos(half), cosInner: Math.cos(half * (1 - softness)), shadow: matrix,
    }
  })
  // Where the sun is in the picture, for its rays: far along the light, from the camera.
  let rays: object | null = null
  if (world.rays !== undefined) {
    const far: M.Vec = view.perspective ? toward : [0, 0, 0]
    const [vx, vy, vz] = [M.dot(far, right), M.dot(far, up), M.dot(far, forward)]
    const visible = view.perspective && vz > 0.05
    rays = {
      strength: world.rays.strength ?? 0.6,
      decay: world.rays.decay ?? 0.97,
      sun: visible ? [0.5 + vx * sx / vz / 2, 0.5 - vy * sy / vz / 2] : [0.5, 0.5],
      visible,
    }
  }
  const focus = world.camera.focus
  const blur = focus === undefined ? 0 : focus.blur * height
  const skyDrawn = world.sky
  const sunSize = (skyDrawn?.sun?.size ?? 1.5) * Math.PI / 360
  const settings = {
    samples: world.samples ?? 1,
    viewProj: columns(multiply(projection, viewRows)),
    view: columns(viewRows),
    eye, right, up, forward,
    projection: [sx, sy, view.perspective ? 1 : 0],
    light: {
      toward,
      ambient: light?.ambient ?? 0.3,
      sun: M.channels(light?.color ?? "#FFFFFF"),
      sky: M.channels(sky),
      ground: M.channels(light?.ground ?? sky),
    },
    shadow,
    lights,
    sky: skyDrawn === undefined ? null : {
      zenith: M.channels(skyDrawn.zenith ?? "#5B8FE6"),
      horizon: M.channels(skyDrawn.horizon ?? "#D6E6FF"),
      below: M.channels(skyDrawn.ground ?? "#9AA3AD"),
      sunRadius: Math.cos(sunSize),
      glow: skyDrawn.sun?.glow ?? 1,
    },
    fog: world.fog === undefined ? null : {
      color: M.channels(world.fog.color), near: world.fog.near, far: world.fog.far,
      base: world.fog.height?.base ?? 0, falloff: world.fog.height?.falloff ?? 0,
    },
    occlusion: world.occlusion === undefined ? null : { radius: world.occlusion.radius, strength: world.occlusion.strength ?? 1 },
    focus: focus === undefined ? null : {
      distance: focus.distance ?? Math.max(1e-3, M.dot(M.subtract(world.camera.target ?? [0, 0, 0], eye), forward)),
      blur,
      widest: Math.min(blur * 3, height * 0.08),
    },
    background: world.background === undefined ? null : M.channels(world.background),
    bloom: world.bloom === undefined ? null : {
      strength: world.bloom.strength ?? 0.8, threshold: world.bloom.threshold ?? 0.9, radius: world.bloom.radius ?? 24,
    },
    outline: world.outline === undefined ? null : {
      color: M.channels(world.outline.color ?? "#000000"), width: world.outline.width ?? 2,
      depth: world.outline.depth ?? 0.05, normal: world.outline.normal ?? 0.4,
    },
    rays,
  }
  // What lets light through goes after the rest, farthest first.
  const solid = placed.filter(({ clear }) => !clear)
  const clear = placed
    .filter(({ clear }) => clear)
    .map((thing) => ({ thing, depth: M.dot(M.subtract(thing.center, eye), forward) }))
    .sort((a, b) => b.depth - a.depth)
    .map(({ thing }) => thing)
  const rows = new Float32Array((solid.length + clear.length) * 40)
  ;[...solid, ...clear].forEach(({ row }, index) => rows.set(row, index * 40))
  return { json: JSON.stringify(settings), rows, palette: Float32Array.from(frame.palette) }
}

/**
 * Gets a source's meshes and textures onto the GPU, and returns how it draws a world, or the
 * average of its exposures, into a canvas, with the frame's own textures, its inputs, by name.
 */
export const stage = Effect.fnUntraced(function* (
  source: string,
  meshes: Readonly<Record<string, Mesh>>,
  textures: Readonly<Record<string, Texture>>,
  own: Readonly<Record<string, Texture>>,
) {
  const failed = (cause: unknown) => cause instanceof Pixels.SourceFailed ? cause : new Pixels.SourceFailed({ source, message: describe(cause), cause })
  const { Renderer, methods } = yield* binding(source)
  return yield* Effect.try({
    try: () => {
      const renderer: object = Reflect.construct(Renderer, [])
      let statics = 0
      const add = (name: string, texture: Texture) => {
        const index: unknown = Reflect.apply(methods.addTexture, renderer, [texture.width, texture.height, texture.rgba, texture.sampling === "pixelated"])
        if (typeof index !== "number") throw new Error(`The renderer didn't take the texture "${name}"`)
        statics = index + 1
        return index
      }
      const pictures = new Map<string, number>()
      for (const [name, texture] of Object.entries(textures)) pictures.set(name, add(name, texture))
      const staged = new Map<string, Staged>()
      for (const [name, mesh] of Object.entries(meshes)) {
        const index: unknown = Reflect.apply(methods.addMesh, renderer, [interleave(mesh), mesh.triangles, mesh.doubleSided === true])
        if (typeof index !== "number") throw new Error(`The renderer didn't take the mesh "${name}"`)
        const { low, high } = boundsOf(mesh)
        const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((bits): M.Vec => [
          (bits & 1 ? high[0] : low[0]) ?? 0, (bits & 2 ? high[1] : low[1]) ?? 0, (bits & 4 ? high[2] : low[2]) ?? 0,
        ])
        const picture = own[name]
        staged.set(name, { index, mesh, corners, texture: picture === undefined ? -1 : add(`${name}'s own`, picture) })
      }
      return (canvas: Pixels.Canvas, shot: World | Exposures, inputs: Pixels.Inputs): Effect.Effect<void, Pixels.SourceFailed> => Effect.gen(function* () {
        const worlds = "exposures" in shot ? shot.exposures : [shot]
        // The frame's own textures come after the source's, numbered on from them.
        const named = new Map(pictures)
        const frameTextures = [...inputs.entries()].map(([name, input], index) => {
          named.set(name, statics + index)
          return { width: input.width, height: input.height, rgba: input.rgba, pixelated: false }
        })
        const frames = yield* Effect.try({
          try: () => worlds.map((world) => frameOf(world, canvas.width, canvas.height, staged, named)),
          catch: failed,
        })
        const drawn = yield* Effect.tryPromise({
          try: (): Promise<unknown> => Promise.resolve(Reflect.apply(methods.render, renderer, [
            canvas.width, canvas.height, frames.map(({ json }) => json), frames.map(({ rows }) => rows), frames.map(({ palette }) => palette), frameTextures,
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
