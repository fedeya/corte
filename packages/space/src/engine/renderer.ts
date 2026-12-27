import { localLighting, reflectionSource, planarCall } from "./mirror.ts"
import * as M from "./math.ts"
import * as Shadows from "./shadows.ts"
import {
  usesPlanar,
  surfacePlacement,
  densityOf,
  bindingOf,
  pieceOf,
  materialOver,
  runsOf,
  finishOf,
  packedGrid,
  type Run,
} from "./surfaces.ts"
import * as Layers from "./layers.ts"
import * as Facing from "./facing.ts"
import * as Groups from "./groups.ts"
import * as Area from "./area.ts"
import * as Detail from "./detail.ts"
import * as V from "@corte/runtime/Vector"
import * as Pass from "./pass.ts"
import { type Definition, perspectiveNear, type Registered } from "@corte/core/internal/space-engine"
import * as Clouds from "./points.ts"
import { checkColumns, gatherColumns } from "./attributes.ts"
import * as Computes from "./computes.ts"
import * as Copies from "./copies.ts"
import { mapRole } from "../shader.ts"
import { drawnPixelated } from "./resources.ts"
import { blend, type MorphGeometry as Morph } from "@corte/assets/internal/mesh-geometry"
import { writeMorph } from "./morph.ts"
import { deform, restOf } from "./deform.ts"
import * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import * as Record from "effect/Record"
import * as Pixels from "@corte/core/Pixels"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import {
  type Camera,
  type Material,
  type Mesh,
  type Shape,
  type Panorama,
  type Texture,
  InvalidPartError,
  PartUnreadableError,
  GpuFailedError,
  InvalidSurfacesError,
  SpaceError,
} from "@corte/core/Space"
import type { Group, PointLight, Reflections, SpotLight, Thing, World, Shot } from "../world.ts"
import {
  Finish,
  INSTANCE_FLOATS,
  INSTANCE_HEADER,
  type Instance,
  InstanceFlags,
  Vertex,
  type WorldSettings,
  writeInstance,
} from "../internal/generated/space-native.ts"
import type { GpuError } from "@corte/core/internal/gpu"
import { type Gpu, nativeStages, type Retain } from "./gpu.ts"
import type { Instances } from "./instances.ts"
import { cameraFor, lampsFor } from "./scene-objects.ts"
import { pose, paletteOf, localPlacement, type Posed } from "./pose.ts"

// The adapter between Space and the GPU it draws on (`gpu.ts`). TypeScript places the things,
// nested groups and all, poses their skeletons, works out the camera's matrices and the boxes the
// lights' shadow maps cover, and hands each frame over as a little JSON, a flat list of instances,
// a row of floats a thing, and the joints of their skins.

/** The GPU's failure, as the failure of the source that asked. */
const failedSource = (source: string) => (cause: GpuError) =>
  new Pixels.SourceError({ source, reason: new GpuFailedError({ cause }) })

/** `text`'s outlines in a font, made solid by the GPU's own tessellator. */
export const textMesh = Effect.fnUntraced(function* (
  gpu: Gpu["Service"],
  source: string,
  font: Uint8Array,
  text: string,
  depth: number,
  spacing: number,
) {
  const { positions, normals, uvs, triangles } = yield* gpu
    .solidText(font, text, { depth, tolerance: 0.002, spacing })
    .pipe(Effect.mapError(failedSource(source)))
  const mesh: Mesh = { positions, normals, uvs, triangles }
  return mesh
})

/**
 * A mesh as the GPU reads it: a vertex's floats interleaved, with its joints, weights and
 * tangents, zero where it has none.
 */
const interleave = (mesh: Mesh, original: ReadonlyArray<number>, marker: number): Float32Array => {
  const count = mesh.positions.length / 3
  const out = new Float32Array(count * Vertex.floats)
  const skin = mesh.scene?.skin
  for (let index = 0; index < count; index++) {
    const at = index * Vertex.floats
    for (let k = 0; k < 3; k++) {
      out[at + Vertex.position + k] = mesh.positions[index * 3 + k] ?? 0
      out[at + Vertex.normal + k] = mesh.normals[index * 3 + k] ?? 0
      out[at + Vertex.color + k] = mesh.colors?.[index * 3 + k] ?? 1
    }
    // Its index in the mesh it was cut from, which tangent splits keep: what a morph's, a field's
    // or a cloud's rows are found by.
    out[at + Vertex.position + 3] = original[index] ?? index
    out[at + Vertex.color + 3] = mesh.alphas?.[index] ?? 1
    out[at + Vertex.uv] = mesh.uvs?.[index * 2] ?? 0
    out[at + Vertex.uv + 1] = mesh.uvs?.[index * 2 + 1] ?? 0
    for (let k = 0; k < 4; k++) {
      out[at + Vertex.joints + k] = skin?.joints[index * 4 + k] ?? 0
      out[at + Vertex.weights + k] = skin?.weights[index * 4 + k] ?? 0
    }
    if (marker) out[at + Vertex.joints + 3] = marker
    // A tangent goes as a direction of length 1, however long it was given: only its way counts.
    const t = (k: number) => mesh.tangents?.[index * 4 + k] ?? 0
    const length = Math.hypot(t(0), t(1), t(2)) || 1
    for (let k = 0; k < 3; k++) out[at + Vertex.tangent + k] = t(k) / length
    out[at + Vertex.tangent + 3] = t(3)
  }
  return out
}

/** A mesh's box: its lowest and highest corner. */
const boundsOf = (mesh: Mesh, vertices?: ReadonlyArray<number>) => {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  const count = vertices?.length ?? mesh.positions.length / 3
  for (let i = 0; i < count; i++) {
    const offset = 3 * (vertices?.[i] ?? i)
    for (let axis = 0; axis < 3; axis++) {
      const value = mesh.positions[offset + axis] ?? 0
      low[axis] = Math.min(low[axis] ?? 0, value)
      high[axis] = Math.max(high[axis] ?? 0, value)
    }
  }
  // A skinned mesh moves beyond where it was bound: half again as much room round it.
  if (mesh.scene?.skin !== undefined) {
    for (let axis = 0; axis < 3; axis++) {
      const [lo = 0, hi = 0] = [low[axis], high[axis]]
      const pad = (hi - lo) * 0.5
      low[axis] = lo - pad
      high[axis] = hi + pad
    }
  }
  return { low, high }
}

const cornersOf = (part: Mesh, vertices?: ReadonlyArray<number>) => {
  const { low, high } = boundsOf(part, vertices)
  return [0, 1, 2, 3, 4, 5, 6, 7].map((bits): V.Vec => [
    (bits & 1 ? high[0] : low[0]) ?? 0,
    (bits & 2 ? high[1] : low[1]) ?? 0,
    (bits & 4 ? high[2] : low[2]) ?? 0,
  ])
}

interface Geometry {
  readonly gather?: ReturnType<typeof gatherColumns>
  readonly morph?: Morph
  readonly mesh: Mesh
  readonly rest: () => ReturnType<typeof restOf>
}

/**
 * A surface of a mesh, staged as a mesh of its own: its name, what it's made of, the texture of
 * its own it's painted with when a thing names none, or -1, which of its material's numbers its
 * pictures scale pixel by pixel (`Finish`), its own normal map's texture or -1, whether it blends
 * by its picture's alpha, whether it glows in a color of its own, and its box's corners.
 */
interface Piece {
  readonly node?: number
  readonly local?: Geometry
  readonly firstVertex: number
  readonly vertices: ReadonlyArray<number> | undefined
  readonly index: number
  readonly name?: string
  readonly material?: Material
  readonly baseColor: V.Vec
  readonly texture: number
  readonly thicknessTransform?: M.Affine
  readonly pictured: number
  /** Which of its layer maps it has (`LayerMaps`), and what its own colors and ranges say. */
  readonly layerMaps: number
  readonly own: Run
  readonly normalMap: number
  readonly blend: boolean
  readonly glows: boolean
  readonly corners: ReadonlyArray<V.Vec>
}

interface Staged extends Geometry {
  readonly restPose: ReadonlyArray<Posed> | undefined
  readonly fields: ReadonlyArray<Registered>
  /** Its surfaces, each staged as a mesh of its own, with what it's made of. */
  readonly pieces: ReadonlyArray<Piece>
  /** Its surfaces' names, as a thing's `materials` name them. */
  readonly names: ReadonlySet<string>
}

interface Meshes {
  readonly get: (mesh: string | Shape) => Staged | undefined
  readonly keys: () => Iterable<string>
  /** A point cloud's buffer, by the key its world names. */
  readonly clouds?: Clouds.Buffers
}

type Calls = Array<WorldSettings["shaders"][number]>
/** A frame being laid out, with its columns of floats (shader attributes, clouds' buffers) and the runs that write some. */
interface Frame extends Computes.Work {
  /** The arrays the shot holds: clouds' buffers and the arrays its runs and packed clouds read. */
  readonly buffers: Clouds.Buffers | undefined
  readonly graph: Pass.Graph
  readonly eye?: M.View["eye"]
  readonly shaders: Calls
  readonly palette: Array<number>
  /** Which views draw what's placed now, for the parts with levels of detail. */
  readonly detail: Detail.Choosing
  /**
   * Draws a copy of a group that says what it reflects, placed by `matrix`: the rows it places
   * meanwhile reflect that, unless a group inside it says otherwise.
   */
  readonly reflect?: (matrix: M.Affine, draw: () => void) => void
  /**
   * Draws each of an h.detail's levels among copies placed on the GPU, placed by `matrix` in a
   * copy: every level is written, and each copy chooses for itself, on the GPU, which it draws.
   */
  readonly copyLevels?: (matrix: M.Affine, levels: ReadonlyArray<Detail.Level>, draw: (level: number) => void) => void
  readonly place: (
    row: Instance,
    matrix: M.Affine,
    piece: Piece,
    casts: boolean,
    clear: boolean,
    surroundings: boolean,
    bounce: boolean,
    spriteDepth?: number,
  ) => void
}
type Draw = (parent: M.Affine, paint: Groups.Modulation) => void
interface Plan {
  readonly readsParent: boolean
  readonly count: number
  readonly draw: Draw
}

/**
 * The pictures a frame's things name, numbered: the source's textures and the frame's own, the
 * source's normal maps, and which of the frame's own it draws, `inputs`. A picture drawn for the
 * frame is a texture or a normal map as its things use it, and `uses` keeps which.
 */
interface Pictures {
  readonly programs: ReadonlyMap<string, { readonly index: number; readonly definition: Definition }>
  readonly textures: ReadonlyMap<string, number>
  readonly normalMaps: ReadonlyMap<string, number>
  /** The source's panoramas, numbered apart from its textures. */
  readonly panoramas: ReadonlyMap<string, number>
  readonly inputs: ReadonlyMap<string, number>
  readonly uses: Map<string, "texture" | "normalMap">
}

// A frame is laid out in plain loops, which throw this where a thing names a part wrong; drawing
// catches it as the source's error.
const isInvalidPart = Schema.is(InvalidPartError)

/** A part named wrong at `thing`, where the world has it, as `things[2]`, in its `field`. */
const invalid = (thing: string, field: InvalidPartError["field"], named: string, issue: string) =>
  new InvalidPartError({ at: `${thing}.${field}`, field, named, issue })

/** A picture of the frame's own, used as `use`: the same one can't be both a texture and a normal map. */
const usedAs = (pictures: Pictures, name: string, use: "texture" | "normalMap", thing: string) => {
  const index = pictures.inputs.get(name)
  if (index === undefined) return undefined
  const before = pictures.uses.get(name)
  if (before !== undefined && before !== use) {
    throw invalid(
      thing,
      use,
      name,
      `"${name}" is drawn once a frame, and things use it both as a texture and as a normal map, which read its pixels differently: draw each in a texture input of its own`,
    )
  }
  pictures.uses.set(name, use)
  return index
}

// Pack one vec4 per field, shared by every instance of a material run. Zero means plain.
const bindShader = (
  call: Pass.Call,
  layer: string | undefined,
  pictures: Pictures,
  frame: Frame,
  texture: number,
  here: string,
  target?: Pass.Plane | "post",
  run?: {
    readonly vertexCount: number
    readonly instanceCount: number
    readonly first: number
    readonly gather: Geometry["gather"]
    readonly finish: number
  },
) => {
  const program = pictures.programs.get(call.name)
  const problem = (message: string) => invalid(here, "shader", call.name, call.name + ": " + message)
  if (!program) throw problem("No program is registered with this name")
  if ((program.definition.post !== undefined) !== (target === "post")) {
    throw problem("Apply post effects to the world and material shaders to surfaces")
  }
  if (program.definition.compute !== undefined || program.definition.simulation !== undefined) {
    throw problem("A compute program draws nothing: give its outputs to a cloud or a shader")
  }
  // The same rest plane that selects the camera also projects the lookup.
  const values =
    target && target !== "post" && Pass.planar(call)
      ? { ...call.params, _reflectionPlane: [...target.normal, V.dot(target.normal, target.point)] as const }
      : call.params
  const params = Computes.uniforms(program.definition.params, values, problem)
  const sources = { programs: pictures.programs, buffers: frame.buffers, problem }
  const slots = frame.graph.bind(call, frame.shaders.length + 1, layer, here, target)
  // The camera's pictures, then the pictures the grids hold: a mask is a value of the call's own.
  const inputs: Array<number> = []
  for (const [key, role] of program.definition.camera) {
    if (role === "mask") {
      const name = call.camera[key]
      if (!name) throw problem("Missing layer for " + key)
      params.push(frame.graph.layer(name), 0, 0, 0)
      continue
    }
    const slot = slots.get(key)
    if (slot === undefined) throw problem("Missing camera pass for " + key)
    inputs.push(slot)
  }
  const picture = (name: string, read: "color" | "data") => {
    const role = mapRole(read)
    const index =
      usedAs(pictures, name, role, here) ?? (role === "texture" ? pictures.textures : pictures.normalMaps).get(name)
    if (index === undefined) throw problem("Unknown picture: " + name)
    return index
  }
  const layout = program.definition.attributes ?? []
  if (layout.length !== (call.attributes?.length ?? 0)) throw problem("The attribute layout changed")
  const attributes: Array<number> = []
  if (run && call.attributes?.length) {
    checkColumns(call, here, run.instanceCount, run.vertexCount)
    params.push(run.first, run.finish, 0, 0)
    for (const [i, column] of call.attributes.entries()) {
      const field = layout[i]
      if (!field || field.name !== column.name || field.step !== column.step || field.size !== column.size) {
        throw problem("Unexpected attribute " + column.name)
      }
      if ("computed" in column) {
        attributes.push(Computes.computedColumn(frame, column.computed, sources))
        continue
      }
      const values = column.step === "vertex" && run.gather ? run.gather(column) : column.values
      attributes.push(Computes.columnFor(frame, values))
    }
  }
  const data = Computes.dataCalls(frame, program.definition.inputs, call.data ?? {}, sources, picture)
  inputs.push(...data.pictures)
  return frame.shaders.push({ program: program.index, params, inputs, texture, attributes, data: data.calls })
}

const expanded = (piece: Piece, margin: number): Piece =>
  margin === 0
    ? piece
    : {
        ...piece,
        corners: piece.corners.map(([x, y, z], i): V.Vec => [
          x + (i & 1 ? margin : -margin),
          y + (i & 2 ? margin : -margin),
          z + (i & 4 ? margin : -margin),
        ]),
      }

/** What a source holds by these names, for an error that names what's there: "there are wood, tiles". */
const holding = (names: Iterable<string>, kind: string) => {
  const all = [...names]
  return all.length === 0 ? `the source has no ${kind}` : `there are ${all.join(", ")}`
}

// Copies placed on the GPU from columns, at most as many rows as a storage buffer binds: 128 MiB.
const maxCopyRows = Math.floor((128 * 1024 * 1024) / (Computes.copyRowFloats * Float32Array.BYTES_PER_ELEMENT))

const targetIssue = (path: string) =>
  `${path}.target needs each copy's world position to aim at a world point. Place the outer copies with rows, or set target on the batch to turn it as a whole`

/**
 * What in a batch's things needs each copy's place on the CPU, which copies placed on the GPU
 * don't have, as what to change: a part facing the camera, copies placed on the GPU within copies,
 * levels of detail, a world target, or a group or a thing that reflects, or is lit by, what's round it.
 */
const needsPlaces = (things: ReadonlyArray<Thing | Group>, at: string): string | undefined => {
  for (const [index, thing] of things.entries()) {
    const here = `${at}[${index}]`
    if (thing.target !== undefined) return targetIssue(here)
    if (thing.reflections === "surroundings" || thing.ambient === "surroundings") {
      return `${here} sees what's round each copy, from where the copy is: give it reflections and ambient of "sky", or place the copies with rows`
    }
    if ("mesh" in thing) {
      const kind = typeof thing.mesh === "string" ? undefined : thing.mesh.kind
      if (kind === "sprite" || kind === "ribbon" || kind === "points") {
        return `${here} is h.${kind === "points" ? "points" : kind}, which faces the camera from where each copy is: copy a solid part, or place the copies with rows`
      }
      continue
    }
    if ("levels" in thing) {
      // Each copy chooses its level on the GPU: what each level holds is copied as any part is.
      for (const [i, level] of thing.levels.entries()) {
        const found = needsPlaces(level.things, `${here}.levels[${i}].things`)
        if (found !== undefined) return found
      }
      continue
    }
    if (thing.copies !== undefined) {
      return `${here} places copies on the GPU within copies placed on the GPU: give the inner copies rows, or make one batch of every copy`
    }
    const aimed = thing.placements?.findIndex((row) => row.target !== undefined && Groups.coverage(row) > 0)
    if (aimed !== undefined && aimed >= 0) return targetIssue(`${here}.placements[${aimed}]`)
    const inner = "things" in thing ? needsPlaces(thing.things, `${here}.things`) : undefined
    if (inner !== undefined) return inner
    if ("variants" in thing) {
      for (const [i, variant] of thing.variants.entries()) {
        const found = needsPlaces(variant.things, `${here}.variants[${i}].things`)
        if (found !== undefined) return found
      }
    }
  }
  return undefined
}

// Resolve names, pose each skeleton and prepare materials once per template per
// sample. Copy order is significant for equal-depth transparent surfaces.
const prepare = (
  things: ReadonlyArray<Thing | Group>,
  meshes: Meshes,
  pictures: Pictures,
  frame: Frame,
  at: string,
  path: Pass.Path = Pass.root,
  instanceCount = 1,
  inherited?: Reflections,
  local = false,
  lit = false,
): Plan => {
  const { textures, normalMaps } = pictures
  const draws: Array<Draw> = []
  let readsParent = false
  let count = 0
  for (const [place, thing] of things.entries()) {
    const here = `${at}[${place}]`
    const lighting = localLighting(thing.reflections, local)
    const bounce = localLighting(thing.ambient, lit)
    // A group or a mesh that reflects what's round it, or is lit by it, sees it from its middle.
    const sees = thing.reflections === "surroundings" || thing.ambient === "surroundings"
    if ("variants" in thing) {
      const templates = new Map<string, Plan>()
      const used = Groups.visibleVariants(thing.placements)
      if (used.size === 0) continue
      for (const [index, variant] of thing.variants.entries()) {
        if (used.has(variant.name)) {
          templates.set(
            variant.name,
            prepare(
              variant.things,
              meshes,
              pictures,
              frame,
              `${here}.variants[${index}].things`,
              Pass.under(path, thing, variant.name),
              thing.placements.length,
              thing.reflections ?? inherited,
              lighting,
              bounce,
            ),
          )
        }
      }
      const selected = (name: string | undefined) => {
        const result = name === undefined ? undefined : templates.get(name)
        if (result === undefined) throw new RangeError(`Unknown variant "${name}" at ${here}`)
        return result
      }
      let total = 0
      for (const [name, copies] of used) {
        const plan = selected(name)
        total += plan.count * copies
        if (!sees && plan.readsParent) readsParent = true
      }
      if (total === 0) continue
      count += total
      const { reflect } = frame
      draws.push((parent, paint) =>
        Groups.visitGroup(thing, parent, paint, (matrix, tint, name) =>
          sees && selected(name).readsParent && reflect !== undefined
            ? reflect(matrix, () => selected(name).draw(matrix, tint))
            : selected(name).draw(matrix, tint),
        ),
      )
      continue
    }
    if ("things" in thing && thing.copies !== undefined) {
      const { copies } = thing
      if (copies.count === 0) continue
      const label = `h.instances at ${here}`
      const refuse = (issue: string) => invalid(here, "placements", "h.instances", `${label}: ${issue}`)
      const issue = sees
        ? `it sees what's round each copy, from where the copy is: give it reflections and ambient of "sky", or place the copies with rows`
        : needsPlaces(thing.things, `${here}.things`)
      if (issue !== undefined) throw refuse(issue)
      // The copies' place is the GPU's: a part that needs it here, as a mirror on its surface, can't have it.
      const nowhere: Pass.Path = () => {
        throw refuse(
          "a mirror on a copy's surface needs to know where each copy is, and the GPU places them: give the mirror a plane of its own in Space.pass, or place the copies with rows",
        )
      }
      // The batch being drawn: its copies' index in the frame, its matrix, the rows written so far,
      // the h.detail among them, which of their levels hold what's placed now, and each row's.
      let current:
        | {
            readonly index: number
            readonly outer: M.Affine
            readonly mirrored: boolean
            rows: number
            readonly details: Array<{ readonly matrix: M.Affine; readonly heights: ReadonlyArray<number> }>
            readonly held: Array<readonly [number, number]>
            readonly conditions: Array<ReadonlyArray<readonly [number, number]>>
          }
        | undefined
      const template: Frame = {
        ...frame,
        reflect: () => {
          throw refuse(
            'a part in it reflects what\'s round each copy, from where the copy is: give it reflections of "sky", or place the copies with rows',
          )
        },
        copyLevels: (matrix, levels, draw) => {
          if (current === undefined) throw refuse("a level of detail was drawn outside its copies")
          const detail = current.details.length
          // The last level, drawn at any size, as tall a picture as a float holds: JSON has no Infinity.
          current.details.push({ matrix, heights: levels.map((level) => level.pictureHeight ?? 3.4e38) })
          for (const index of levels.keys()) {
            current.held.push([detail, index])
            draw(index)
            current.held.pop()
          }
        },
        place: (row, inner, piece, casts, clear, surroundings, around) => {
          if (current === undefined) throw refuse("a row was placed outside its copies")
          if (clear) {
            throw refuse(
              "a surface in it is clear (an opacity below 1, a blending shader, glass or a picture's alpha), and copies placed on the GPU can't be sorted back to front: make it opaque, or place the copies with rows",
            )
          }
          // Every copy's part, wherever its column puts it, within one box round them all.
          const from: [number, number, number] = [Infinity, Infinity, Infinity]
          const to: [number, number, number] = [-Infinity, -Infinity, -Infinity]
          for (const local of piece.corners) {
            const corner = M.point(inner, local)
            for (const axis of [0, 1, 2] as const) {
              from[axis] = Math.min(from[axis], corner[axis])
              to[axis] = Math.max(to[axis], corner[axis])
            }
          }
          const { low, high } = Copies.spread(copies, from, to)
          const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((bits): V.Vec => [
            bits & 1 ? high[0] : low[0],
            bits & 2 ? high[1] : low[1],
            bits & 4 ? high[2] : low[2],
          ])
          const mirrored = ((row.flags & InstanceFlags.mirrored) !== 0) !== current.mirrored
          current.rows++
          current.conditions.push([...current.held])
          frame.place(
            {
              ...row,
              copies: current.index,
              flags: (row.flags & ~InstanceFlags.mirrored) | (mirrored ? InstanceFlags.mirrored : 0),
            },
            current.outer,
            { ...piece, corners },
            casts,
            false,
            surroundings,
            around,
          )
        },
      }
      // Whether the copies hold levels of detail, which each copy chooses on the GPU for each view.
      const usedBefore = frame.detail.used
      frame.detail.used = false
      const nested = prepare(
        thing.things,
        meshes,
        pictures,
        template,
        `${here}.things`,
        nowhere,
        copies.count,
        thing.reflections ?? inherited,
        lighting,
        bounce,
      )
      const holdsLevels = frame.detail.used
      frame.detail.used ||= usedBefore
      if (nested.count === 0) continue
      // A buffer the GPU writes rows into binds at most 128 MiB: more copies go in runs of as many as
      // fit. With levels of detail, each view that chooses has a run of every row of its own; the
      // views are known once the world's passes are, so its rows are kept for as many as can choose.
      const runOf = (views: number) => Math.floor(maxCopyRows / (nested.count * views))
      if (runOf(holdsLevels ? Detail.views : 1) === 0) {
        throw refuse(
          holdsLevels
            ? `a copy of it has ${nested.count} surfaces among its levels of detail, and the GPU places at most ${maxCopyRows} rows at once, for each of up to ${Detail.views} views: copy fewer surfaces`
            : `a copy of it has ${nested.count} surfaces, and the GPU places at most ${maxCopyRows} rows at once: copy fewer surfaces`,
        )
      }
      count += nested.count * Math.ceil(copies.count / runOf(holdsLevels ? Detail.views : 1))
      if (nested.readsParent) readsParent = true
      const sources = { programs: pictures.programs, buffers: frame.buffers, problem: refuse }
      draws.push((parent, paint) => {
        const outer = M.placeIn(parent, thing)
        const mirrored = M.normalsOf(outer).mirrored
        const perRun = runOf(holdsLevels ? frame.detail.seen.length : 1)
        for (let first = 0; first < copies.count; first += perRun) {
          const batch = {
            index: frame.copies.length,
            outer,
            mirrored,
            rows: 0,
            details: [],
            held: [],
            conditions: [],
          } satisfies NonNullable<typeof current>
          current = batch
          // A copy's shader reads its own row of instance attributes: the GPU writes it where this says.
          nested.draw(M.identity, { ...paint, row: -1 })
          current = undefined
          if (batch.rows === 0) return
          const run = { first, count: Math.min(perRun, copies.count - first) }
          const levels =
            batch.details.length === 0
              ? undefined
              : { views: frame.detail.seen, details: batch.details, conditions: batch.conditions }
          Computes.placedCopies(frame, label, copies, run, batch.rows, outer, sources, levels)
        }
      })
      continue
    }
    if ("levels" in thing) {
      // Every level is made ready, since any view may choose any; each copy draws only the levels
      // its views chose, each once, with the bits of the views that chose it.
      const { detail, reflect, copyLevels } = frame
      detail.used = true
      detail.depth++
      const plans = thing.levels.map((level, index) =>
        prepare(
          level.things,
          meshes,
          pictures,
          frame,
          `${here}.levels[${index}].things`,
          Pass.under(path, thing),
          instanceCount,
          thing.reflections ?? inherited,
          lighting,
          bounce,
        ),
      )
      detail.depth--
      const total = plans.reduce((sum, plan) => sum + plan.count, 0)
      if (total === 0) continue
      count += total
      const reads = plans.some((plan) => plan.readsParent)
      if (!sees && reads) readsParent = true
      const levels = thing.levels
      draws.push((parent, paint) => {
        const matrix = M.placeIn(parent, thing)
        if (copyLevels !== undefined) {
          copyLevels(matrix, levels, (index) => plans[index]?.draw(matrix, paint))
          return
        }
        const outer = detail.mask
        const chosen = Detail.masks(levels, matrix, detail.seen, outer)
        const every = 2 ** detail.seen.length - 1
        const drawn = () => {
          for (const [index, plan] of plans.entries()) {
            const views = chosen[index] ?? 0
            if (views === 0) continue
            detail.mask = views === every ? 0 : views
            plan.draw(matrix, paint)
          }
          detail.mask = outer
        }
        if (sees && reads && reflect !== undefined) reflect(matrix, drawn)
        else drawn()
      })
      continue
    }
    if ("things" in thing) {
      const copies = Groups.visibleCopies(thing)
      if (copies === 0) continue
      const nested = prepare(
        thing.things,
        meshes,
        pictures,
        frame,
        `${here}.things`,
        Pass.under(path, thing),
        thing.placements?.length ?? instanceCount,
        thing.reflections ?? inherited,
        lighting,
        bounce,
      )
      if (nested.count === 0) continue
      count += nested.count * copies
      if (!sees && nested.readsParent) readsParent = true
      const { reflect } = frame
      draws.push((parent, paint) =>
        Groups.visitGroup(
          thing,
          parent,
          paint,
          sees && nested.readsParent && reflect !== undefined
            ? (matrix, tint) => reflect(matrix, () => nested.draw(matrix, tint))
            : nested.draw,
        ),
      )
      continue
    }
    const name = typeof thing.mesh === "string" ? thing.mesh : thing.mesh.kind
    const staged = meshes.get(thing.mesh)
    if (staged === undefined) {
      throw invalid(here, "mesh", name, `No mesh is named "${name}"; ${holding(meshes.keys(), "meshes")}`)
    }
    const { mesh } = staged
    const shape = typeof thing.mesh === "string" ? undefined : thing.mesh
    const sprite = shape?.kind === "sprite" ? shape : undefined
    const ribbon = shape?.kind === "ribbon" ? Facing.ribbonSample(shape, frame.palette) : undefined
    const points = shape?.kind === "points" ? shape : undefined
    // An empty cloud draws nothing: a population can be empty for a while.
    if (points?.count === 0) continue
    // A cloud's points: a buffer the shot holds, or columns the GPU packs them from.
    const packed = points !== undefined && typeof points.data !== "string" ? points.data : undefined
    const stored = points !== undefined && typeof points.data === "string" ? meshes.clouds?.get(points.data) : undefined
    if (
      points &&
      packed === undefined &&
      (stored === undefined || stored.data.length !== points.count * Clouds.pointFloats)
    ) {
      throw invalid(
        here,
        "mesh",
        "points",
        `The source holds no buffer of ${points.count} points named "${String(points.data)}": draw clouds with h.points in a Space view`,
      )
    }
    // Bound a surface by its grid and a cloud by its centers plus its widest point.
    const reach = points ? (points.diameter * points.widest) / 2 : 0
    const surface = shape?.kind === "isosurface" ? shape : undefined
    const box = points ?? surface
    const boxCorners =
      box &&
      [0, 1, 2, 3, 4, 5, 6, 7].map((bits): V.Vec => [
        bits & 1 ? box.high[0] + reach : box.low[0] - reach,
        bits & 2 ? box.high[1] + reach : box.low[1] - reach,
        bits & 4 ? box.high[2] + reach : box.low[2] - reach,
      ])
    const rowsPerCopy = points ? Math.ceil(points.count / Clouds.pointsPerRow) : 1
    const facesCamera = Shadows.facesCamera(thing)
    const posed = thing.animation !== undefined || thing.nodes !== undefined ? pose(mesh, thing, here) : undefined
    if (posed !== undefined && Result.isFailure(posed)) throw posed.failure
    const transforms = posed?.success.nodes ?? staged.restPose
    let skinBase = -1
    if (mesh.scene?.skin !== undefined && transforms !== undefined) {
      skinBase = frame.palette.length / 16
      for (const value of paletteOf(mesh.scene.skin, transforms)) frame.palette.push(value)
    }
    // runsOf keeps a part's surfaces together. Its staged geometry identifies
    // the owner even when two nodes use the same primitive at different places.
    const warp = (geometry: Geometry, node?: Posed) => {
      const skin = geometry.mesh.scene?.skin === undefined ? -1 : skinBase
      const shape = geometry.morph && node ? blend(geometry.morph, node.weights) : undefined
      const fail = (reason: string): never => {
        throw invalid(here, "deformation", name, reason)
      }
      const moved =
        thing.deformation === undefined
          ? undefined
          : deform(
              geometry.mesh,
              geometry.rest(),
              staged.fields,
              thing.deformation,
              frame.palette,
              skin,
              fail,
              shape?.positions,
            )
      const next = moved?.base ?? skin
      const positions = moved?.positions ?? shape?.positions
      return {
        geometry,
        base: shape === undefined ? next : writeMorph(shape, frame.palette, next, fail),
        warped: positions === undefined ? undefined : { ...geometry.mesh, positions },
      }
    }
    let common: ReturnType<typeof warp> | undefined
    let last: ReturnType<typeof warp> | undefined
    const named = thing.materials ?? {}
    for (const key of Object.keys(named)) {
      if (staged.names.has(key)) continue
      const names = [...staged.names]
      throw invalid(
        here,
        "materials",
        key,
        `The mesh "${name}" has no surface named "${key}"; ${names.length === 0 ? "none of its surfaces has a name" : `its surfaces are named ${names.join(", ")}`}`,
      )
    }
    // Each of its surfaces drawn as a thing of its own, where its own box is, the thing's material
    // over the surface's, and its material for the surface's name over both.
    let capture = false
    const surfaces = staged.pieces.flatMap((original) => {
      const node = original.node === undefined ? undefined : transforms?.[original.node]
      if (node?.visible === false) return []
      const geometry = original.local
      const runPlacement = surfacePlacement(mesh, original.own, node)
      const { transform } = runPlacement
      if (geometry !== undefined && last?.geometry !== geometry) last = warp(geometry, node)
      const { base, warped } = geometry === undefined || last === undefined ? (common ??= warp(staged)) : last
      const piece = warped === undefined ? original : { ...original, corners: cornersOf(warped, original.vertices) }
      const { override, call: authored, layer } = bindingOf(thing, piece.name, inherited, here)
      const painted = override?.color ?? thing.color
      const color = painted === undefined ? piece.baseColor : M.linear(painted)
      const chosenTexture = override?.texture ?? thing.texture
      const chosenMap = override?.normalMap ?? thing.normalMap
      // Each named surface can override the mesh's pictures independently.
      let texture: number | undefined
      if (chosenTexture !== undefined) {
        texture = usedAs(pictures, chosenTexture, "texture", here) ?? textures.get(chosenTexture)
        if (texture === undefined) {
          throw invalid(
            here,
            "texture",
            chosenTexture,
            normalMaps.has(chosenTexture)
              ? `"${chosenTexture}" is a normal map, which tilts a surface's light, not a texture of colors: give it as the thing's normalMap`
              : `No texture is named "${chosenTexture}"; ${holding(textures.keys(), "textures")}`,
          )
        }
        if (mesh.uvs === undefined) {
          throw invalid(
            here,
            "texture",
            chosenTexture,
            `The mesh "${name}" has no texture coordinates to paint "${chosenTexture}" by`,
          )
        }
      }
      // A normal map the source holds, or one drawn for the frame in a texture input.
      let normalMap: number | undefined
      if (chosenMap !== undefined) {
        normalMap = normalMaps.get(chosenMap) ?? usedAs(pictures, chosenMap, "normalMap", here)
        if (normalMap === undefined) {
          throw invalid(
            here,
            "normalMap",
            chosenMap,
            textures.has(chosenMap)
              ? `"${chosenMap}" is a texture of colors; a normal map goes in the source's normalMaps, which read its pixels as directions`
              : `No normal map is named "${chosenMap}"; ${holding(normalMaps.keys(), "normal maps")}, and the frame draws none of its own of that name`,
          )
        }
        if (mesh.uvs === undefined) {
          throw invalid(
            here,
            "normalMap",
            chosenMap,
            `The mesh "${name}" has no texture coordinates to lay "${chosenMap}" by`,
          )
        }
      }
      const outer = materialOver(override, thing.material)
      const material = materialOver(outer, piece.material)
      const call = usesPlanar(thing) ? planarCall(authored) : authored
      const source = material?.unlit ? "sky" : reflectionSource(thing.reflections, override?.reflections, lighting)
      const surroundings = source !== "sky"
      // Where its light from all round comes from, by the same rule: an unlit surface takes none.
      const lights = material?.unlit ? "sky" : reflectionSource(thing.ambient, override?.ambient, bounce)
      const around = lights !== "sky"
      if (source === "mesh" || lights === "mesh") capture = true
      if (source === "group" || lights === "group") readsParent = true
      if (points && call?.attributes?.some((column) => column.step === "vertex")) {
        throw invalid(
          here,
          "shader",
          call.name,
          `${call.name}: a point cloud has no vertices of its own to give vertex attributes to. Give each point its color, size or opacity in h.points.geometry, or use instance attributes`,
        )
      }
      if (surface && call?.attributes?.some((column) => column.step === "vertex")) {
        throw invalid(
          here,
          "shader",
          call.name,
          "Space.isosurface changes its vertices. Use position, normal or instance attributes",
        )
      }
      const meshIndex = surface
        ? Computes.surfaceMesh(frame, piece.index, surface, {
            programs: pictures.programs,
            buffers: frame.buffers,
            problem: (message) => invalid(here, "mesh", "isosurface", message),
          })
        : piece.index
      const corners = ribbon?.corners ?? boxCorners
      const bounded = expanded(corners ? { ...piece, corners } : piece, call?.maxDisplacement ?? 0)
      // Blended shaders choose alpha per fragment. Keep them out of solid depth
      // and the shadow maps unless the author explicitly enables casting.
      const blends = call && pictures.programs.get(call.name)?.definition.composite?.alpha === "blend"
      const matte = material?.matte === true
      const { shiny, roughness, metalness, transmission, ior, thickness, metallicMap, roughnessMap } = finishOf(
        outer,
        material,
        { roughness: (piece.pictured & Finish.roughness) !== 0, metalness: (piece.pictured & Finish.metalness) !== 0 },
        !!authored,
      )
      const density = densityOf(override, thing.material, piece.own, runPlacement)
      let column: number | undefined
      const participation = Shadows.participation(thing, { unlit: !!material?.unlit, blends: !!blends, transmission })
      const mode = 4 * frame.graph.layer(layer) + (participation.receive ? 0 : 2) + (material?.unlit === true ? 1 : 0)
      const reads =
        piece.pictured &
        ((roughnessMap ? Finish.roughness : 0) |
          (metallicMap ? Finish.metalness : 0) |
          (outer?.coat?.strength === undefined ? Finish.coat : 0) |
          (outer?.coat?.roughness === undefined ? Finish.coatRoughness : 0))
      const binding = call
        ? Pass.forReader(
            call,
            thing,
            mesh,
            path,
            here,
            (surface) =>
              bindShader(call, layer, pictures, frame, texture ?? piece.texture, here, surface, {
                vertexCount: mesh.positions.length / 3,
                instanceCount,
                first: piece.firstVertex,
                gather: geometry?.gather,
                finish: reads,
              }),
            warped?.positions,
            frame.eye,
          )
        : 0
      if (typeof binding === "function" && frame.detail.depth > 0) {
        throw invalid(
          here,
          "shader",
          call?.name ?? name,
          "A mirror that follows its surface in copies on different planes can't be inside h.detail, where each copy and view chooses its level: give Space.pass an explicit mirror plane, or keep the copies on one plane",
        )
      }
      const baked = outer?.thickness === undefined ? piece.thicknessTransform : undefined
      // The thing's normal map over the surface's own, tilting its normals as much as its
      // material says: the surface's depth was its own map's, so the thing's map takes only what
      // the thing says. Nothing tilts an unlit thing, which no light shades. Past a thousand the
      // normals lie flat along the surface already: the depth stops there, where the GPU's numbers
      // still hold it.
      // What its material says over its base, in palette rows every copy of it this frame shares.
      const layerReads = Layers.readsOf(piece.layerMaps, outer)
      const resolved = Layers.resolve(material, piece.own, layerReads)
      // A thing that lets light through reads its volume maps from that row too.
      const hasLayers = Layers.layered(resolved) || (transmission > 0 && (layerReads & Layers.volume) !== 0)
      let layerRow = -1
      let sharedOptics = -1
      const relief = normalMap ?? piece.normalMap
      const depth = normalMap === undefined ? material?.normalScale : outer?.normalScale
      const tilt = relief < 0 || material?.unlit === true ? 0 : Math.max(-1000, Math.min(1000, depth ?? 1))
      // Unskinned sprite rows address a vec4 in the palette, four per matrix.
      // Allocate the next matrix only as needed. Other templates can interleave.
      let travelSlot = 0
      return (placement: M.Affine, basis: ReturnType<typeof M.normalsOf>, paint: Groups.Modulation) => {
        const shader = typeof binding === "number" ? binding : binding()
        const matrix = transform === undefined ? placement : M.compose(placement, transform)
        const { normal, mirrored } = transform === undefined ? basis : M.normalsOf(matrix)
        const m = (index: number) => matrix[index] ?? 0
        const n = (index: number) => normal[index] ?? 0
        const opacity = (material?.opacity ?? 1) * paint.opacity
        const clear =
          opacity < 1 ||
          piece.blend ||
          !!blends ||
          transmission > 0 ||
          !!ribbon?.faded ||
          !!points?.faded ||
          (facesCamera && texture !== undefined)
        // Positive values carry a dielectric index. A transmitting or layered row points into the
        // same per-sample palette as skinning and deformation, beyond the matte sentinel.
        let optics = shiny ? ior : matte && shader !== 0 ? -1 : 0
        const transmits = transmission > 0 && (opacity > 0 || shader !== 0)
        if (hasLayers && layerRow < 0) {
          layerRow = frame.palette.length / 16
          frame.palette.push(...Layers.layerRows(resolved, layerReads))
        }
        if (transmits) {
          optics = -2 - frame.palette.length / 16
          // The cofactor rows are |det| times the inverse transpose. Convert distances
          // along the actual refracted direction, including unequal scales and shear.
          const opticalPlacement = baked ? M.compose(matrix, baked) : matrix
          const axes = baked ? M.normalsOf(opticalPlacement).normal : normal
          const a = (i: number) => axes[i] ?? 0
          const det = Math.abs(
            (opticalPlacement[0] ?? 0) * a(0) + (opticalPlacement[1] ?? 0) * a(1) + (opticalPlacement[2] ?? 0) * a(2),
          )
          frame.palette.push(
            ...Layers.opticsBlock({
              axes,
              dispersion: resolved.dispersion,
              layers: layerRow,
              transmission,
              ior,
              thickness: thickness * det,
              shiny,
              matte,
              volume: material?.volume !== undefined,
            }),
          )
          if (material?.volume !== undefined) {
            frame.palette.push(...Layers.volumeRow(material.volume))
            if (density) {
              const { grid, toObject } = density
              const problem = (message: string) => invalid(here, "materials", "volume.density", message)
              if (column === undefined) {
                const sources = { programs: pictures.programs, buffers: frame.buffers, problem }
                column = Computes.scalarColumn(frame, grid.cells, grid.values, sources, "volume.density")
                frame.densities.add(column)
              }
              const inverse = M.inverse(
                toObject === (transform ?? M.identity) ? matrix : M.compose(placement, toObject),
              )
              if (!inverse.every((n) => Number.isFinite(Math.fround(n)))) {
                throw problem("volume.density needs an invertible placement. Give every axis a nonzero scale")
              }
              // The last half of the volume row and one extra matrix (density.wgsl).
              const at = frame.palette.length - 8
              frame.palette[at - 1] = column + 1
              frame.palette.splice(at, 8, ...grid.low, grid.free ? 1 : 0, ...grid.high, 0)
              frame.palette.push(...inverse, ...grid.cells, 0)
            }
          }
        } else if (hasLayers) {
          // Nothing passes through it, so every copy reads one block.
          if (sharedOptics < 0) {
            sharedOptics = frame.palette.length / 16
            frame.palette.push(
              ...Layers.opticsBlock({
                axes: undefined,
                dispersion: 0,
                layers: layerRow,
                transmission: 0,
                ior,
                thickness: 0,
                shiny,
                matte: matte && shader !== 0,
              }),
            )
          }
          optics = -2 - sharedOptics
        }
        let sample = ribbon?.base ?? base
        if (sprite && paint.travel) {
          if (travelSlot % 4 === 0) {
            travelSlot = frame.palette.length / 4
            frame.palette.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
          }
          sample = travelSlot++
          frame.palette[sample * 4] = paint.travel[0]
          frame.palette[sample * 4 + 1] = paint.travel[1]
          frame.palette[sample * 4 + 2] = paint.travel[2]
        }
        const casts = participation.casting(opacity).cast
        const row: Instance = {
          mesh: meshIndex,
          views: 0,
          points: -1,
          copies: -1,
          shader,
          texture: texture ?? piece.texture,
          flags:
            (casts ? InstanceFlags.castsShadow : 0) |
            (mirrored && !ribbon && !points ? InstanceFlags.mirrored : 0) |
            (clear ? InstanceFlags.clear : 0) |
            (transmits ? InstanceFlags.transmits : 0) |
            (transmits && material?.volume !== undefined ? InstanceFlags.volume : 0) |
            // Both sides as its material says, or else as its mesh does.
            ((material?.doubleSided ?? mesh.doubleSided === true) ? InstanceFlags.doubleSided : 0),
          normalMap: tilt === 0 ? -1 : relief,
          modelX: [m(0), m(1), m(2), m(3)],
          modelY: [m(4), m(5), m(6), m(7)],
          modelZ: [m(8), m(9), m(10), m(11)],
          normalX: [n(0), n(1), n(2)],
          coat: material?.coat === undefined ? 0 : (material.coat.strength ?? 1),
          normalY: [n(3), n(4), n(5)],
          coatRoughness: material?.coat?.roughness ?? 0.03,
          normalZ: [n(6), n(7), n(8)],
          // Program calls share the finish flags. Reuse that lane for the source row
          // so shadow and camera sorting cannot detach a copy from its attributes.
          finish: call?.attributes?.length ? paint.row : reads,
          color: Groups.tinted(color, paint.tint),
          opacity,
          roughness,
          metalness,
          // A surface that glows in a color of its own glows in it at 1 unless something says.
          emission: material?.emission ?? (piece.glows ? 1 : 0),
          toon: material?.toon ?? 0,
          skin: sample,
          relief: tilt,
          optics,
          unlit: mode,
        }
        if (points !== undefined && (stored !== undefined || packed !== undefined)) {
          // Each row draws the next run of points, from the cloud's column of this frame. Its
          // normal's first row carries the diameter: a card facing the camera needs no normal.
          const column =
            packed === undefined
              ? Computes.columnFor(frame, stored?.data ?? [])
              : Computes.packedColumn(frame, `h.points at ${here}`, points.count, packed, {
                  programs: pictures.programs,
                  buffers: frame.buffers,
                  problem: (message) => invalid(here, "mesh", "points", message),
                })
          for (let first = 0; first < points.count; first += Clouds.pointsPerRow) {
            frame.place(
              { ...row, points: column, skin: first, normalX: [points.diameter, 0, 0] },
              matrix,
              bounded,
              false,
              clear,
              surroundings,
              around,
            )
          }
          return
        }
        frame.place(
          row,
          matrix,
          bounded,
          casts,
          clear,
          surroundings,
          around,
          sprite ? Math.abs(m(10)) * (call?.maxDisplacement ?? 0) : undefined,
        )
      }
    })
    count += surfaces.length * rowsPerCopy
    draws.push((parent, paint) => {
      const world = M.placeIn(parent, thing)
      const matrix = sprite
        ? Facing.spriteMatrix(sprite, world, paint.roll + ("roll" in thing ? (thing.roll ?? 0) : 0))
        : world
      const basis = M.normalsOf(matrix)
      if (capture && frame.reflect && surfaces.length > 0) {
        frame.reflect(matrix, () => {
          for (const surface of surfaces) surface(matrix, basis, paint)
        })
      } else {
        for (const surface of surfaces) surface(matrix, basis, paint)
      }
    })
  }
  return {
    count,
    readsParent,
    draw: (parent, paint) => {
      for (const draw of draws) draw(parent, paint)
    },
  }
}

/** A 4 by 4 matrix given row by row, column by column as WGSL reads it. */
const columns = (rows: ReadonlyArray<ReadonlyArray<number>>): ReadonlyArray<number> =>
  [0, 1, 2, 3].flatMap((column) => rows.map((row) => row[column] ?? 0))

const multiply = (a: ReadonlyArray<ReadonlyArray<number>>, b: ReadonlyArray<ReadonlyArray<number>>) =>
  a.map((row) => [0, 1, 2, 3].map((column) => row.reduce((sum, value, k) => sum + value * (b[k]?.[column] ?? 0), 0)))

/** Rows of a matrix that looks from `eye` along `forward`, with `right` and `up`. */
const looking = (eye: V.Vec, right: V.Vec, up: V.Vec, forward: V.Vec) => [
  [...right, -V.dot(right, eye)],
  [...up, -V.dot(up, eye)],
  [...forward, -V.dot(forward, eye)],
  [0, 0, 0, 1],
]

/** A camera's right and up for looking along `forward`. */
const basis = (forward: V.Vec) => {
  const right = V.unit(V.cross(forward, Math.abs(forward[1]) < 0.99 ? [0, 1, 0] : [0, 0, -1]))
  return { right, up: V.cross(right, forward) }
}

// +X, -X, +Y, -Y, +Z, -Z, in the order lamp_face selects in the shader.
const pointFaces: ReadonlyArray<V.Vec> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
]

const lampView = (position: V.Vec, direction: V.Vec, scale: number, near: number, far: number) => {
  const { right, up } = basis(direction)
  return columns(
    multiply(
      [
        [scale, 0, 0, 0],
        [0, scale, 0, 0],
        [0, 0, far / (far - near), (-far * near) / (far - near)],
        [0, 0, 1, 0],
      ],
      looking(position, right, up, direction),
    ),
  )
}

// Space requests wgpu's default 256 MiB per vertex buffer. The native batches
// omit the instance header, and split rows between opaque and clear buffers.
const bufferRows = Math.floor(
  (256 * 1024 * 1024) / ((INSTANCE_FLOATS - INSTANCE_HEADER) * Float32Array.BYTES_PER_ELEMENT),
)
const checkRows = (count: number, buffers: number) => {
  if (count > bufferRows * buffers) {
    throw new RangeError("The surfaces exceed the GPU buffer. Reduce the number of placements or surfaces per copy")
  }
}

interface PlacedRows {
  readonly rows: Float32Array
  readonly casters: number
  readonly receives: boolean
}

interface Surfaces extends PlacedRows {
  readonly layers: ReadonlyMap<string, number>
  readonly place: (changes: Float64Array) => Float32Array
}

// Share M.affine with full placement. A tiny difference in a sine or cosine
// can flip winding after a group with zero scale is composed with a rotation.
// Only keep rows whose order and material are independent of placement. Each
// node gives its depth, surface count (-1 for groups) and local transform.
const surfacesOf = (things: Instances["base"], meshes: Meshes, pictures: Pictures, retain: Retain): Surfaces | null => {
  let count = 0
  const nodes: Array<number> = []
  const visit = (parts: Instances["base"], depth: number): boolean => {
    for (const part of parts) {
      if (part.target !== undefined) return false
      if ("mesh" in part) {
        // Retained rows can only address staged meshes. A template needs this exposure’s geometry.
        if (
          typeof part.mesh !== "string" &&
          (part.mesh.kind === "sprite" ||
            part.mesh.kind === "ribbon" ||
            part.mesh.kind === "points" ||
            part.mesh.kind === "isosurface")
        ) {
          return false
        }
        const staged = meshes.get(part.mesh)
        // The retained pass has no shot columns or palette. A grid can come
        // from the object, a named edit or the mesh itself.
        if (
          part.material?.shader ||
          part.material?.volumeGrid ||
          Object.values(part.materials ?? {}).some((value) => value.shader || value.volumeGrid) ||
          staged?.pieces.some((piece) => piece.own?.volumeGrid)
        ) {
          return false
        }
        if (part.deformation !== undefined || staged === undefined || staged.mesh.scene !== undefined) {
          return false
        }
        count += staged.pieces.length
        nodes.push(depth, staged.pieces.length)
      } else {
        nodes.push(depth, -1)
      }
      nodes.push(...M.affine(part))
      if ("things" in part && !visit(part.things, depth + 1)) return false
    }
    return true
  }
  if (!visit(things, 0)) return null
  checkRows(count, 2)
  const rows = new Float32Array(count * INSTANCE_FLOATS)
  let written = 0
  let translucent = false
  let casters = 0
  let receives = false
  const place: Frame["place"] = (row, _matrix, _piece, casts, clear) => {
    if (casts) casters++
    receives ||= (row.unlit & 3) === 0
    // A row that reads the palette reads this frame's, which retained rows don't have.
    if (clear || row.optics < -1.5) translucent = true
    writeInstance(rows, written++, row)
  }
  const graph = new Pass.Graph()
  prepare(
    things,
    meshes,
    pictures,
    { ...Computes.work(), buffers: meshes.clouds, palette: [], place, shaders: [], graph, detail: Detail.choosing() },
    "things",
  ).draw(M.identity, Groups.unchanged)
  if (translucent) return null
  checkRows(count, 1)
  return { rows, casters, receives, layers: graph.layers, place: retain(new Float64Array(nodes), rows) }
}

// Preorder index and a 3 by 4 local matrix per change, as read in placement.rs.
const placements = ({ moved }: Instances) => {
  const changes = new Float64Array(13 * moved.length)
  let at = 0
  for (const { index, placement } of moved) {
    changes[at++] = index
    changes.set(M.affine(placement), at)
    at += 12
  }
  return changes
}

const lens = (
  camera: Camera,
  view: M.View,
  width: number,
  height: number,
  near: number,
  far: number,
): Pick<WorldSettings, "viewProj" | "view" | "eye" | "right" | "up" | "forward" | "projection"> => {
  const { eye, right, up, forward } = view
  const viewRows = looking(eye, right, up, forward)
  const sx = (2 * view.scale * height) / width
  const sy = 2 * view.scale
  let projection: ReadonlyArray<ReadonlyArray<number>>
  if (view.perspective) {
    // Reversed depth, 1 at near and 0 at far (infinity when omitted).
    const n = camera.projection.near ?? perspectiveNear
    const f = camera.projection.far
    const slope = f === undefined ? 0 : -n / (f - n)
    projection = [
      [sx, 0, 0, 0],
      [0, sy, 0, 0],
      [0, 0, slope, n * (1 - slope)],
      [0, 0, 1, 0],
    ]
  } else {
    if (!Number.isFinite(near)) [near, far] = [-1, 1]
    near = camera.projection.near ?? Math.min(near - 1, (camera.projection.far ?? Infinity) - 1)
    far = camera.projection.far ?? Math.max(far + 1, near + 1)
    projection = [
      [sx, 0, 0, 0],
      [0, sy, 0, 0],
      [0, 0, -1 / (far - near), far / (far - near)],
      [0, 0, 0, 1],
    ]
  }
  return {
    viewProj: columns(multiply(projection, viewRows)),
    view: columns(viewRows),
    eye,
    right,
    up,
    forward,
    projection: [sx, sy, view.perspective ? 1 : 0],
  }
}

/** A frame as the renderer reads it: its settings, a row of floats a thing, and its joints. */
const frameOf = (
  world: World<string, string>,
  width: number,
  height: number,
  meshes: Meshes,
  pictures: Pictures,
  prefix: string,
  reuse: (world: World<string, string>, used: Pictures, graph: Pass.Graph) => PlacedRows | undefined,
) => {
  const models = (key: string) => meshes.get(key)?.mesh
  const selected = cameraFor(world.camera, models, prefix)
  if (Result.isFailure(selected)) throw selected.failure
  const camera = selected.success
  const view = M.viewOf(camera, width / height)
  const graph = new Pass.Graph()
  const { eye, right, up, forward } = view
  const light = world.light || undefined
  // A panorama sky lights the world alone, unless the world has a light: then a sun too.
  const pictured = world.sky?.kind === "panorama" ? world.sky : undefined
  const sunless = !Shadows.hasSun(world)
  const sun: V.Vec = sunless ? [0, 0, 0] : M.linear(light?.color ?? "#FFFFFF")
  const toward = V.unit(light?.direction ?? [-1, 2, 1.5])
  const sky = light?.sky ?? "#FFFFFF"
  // The sun's shadow map covers what casts shadows, square, and as deep as everything is from the light.
  const sunlight = sun.some((channel) => channel > 0) ? Shadows.settings(light?.shadow, "sun") : undefined
  const sunShadow = sunlight?.intensity === 0 ? undefined : sunlight
  // Reused rows have no transformed bounds to fit a sun map to.
  const retained = view.perspective && !sunShadow ? reuse(world, pictures, graph) : undefined
  let shadow: WorldSettings["shadow"] = null
  const across = V.unit(V.cross(Math.abs(toward[1]) < 0.99 ? [0, 1, 0] : [1, 0, 0], toward))
  const upward = V.cross(toward, across)
  let [left, rightmost, bottom, top, nearest, farthest] = [
    Infinity,
    -Infinity,
    Infinity,
    -Infinity,
    Infinity,
    -Infinity,
  ]
  let [near, far] = [Infinity, -Infinity]
  const shaders: Calls = []
  const palette: Array<number> = []
  const transparent: Array<{ readonly index: number; readonly depth: number; readonly center: V.Vec }> = []
  let written = 0
  const origin: ReadonlyArray<V.Vec> = [[0, 0, 0]]
  let casters = retained?.casters ?? 0
  let receives = retained?.receives ?? false
  // Stream opaque surfaces into the native buffer. Only translucent rows need
  // sorting. Accumulate the camera and shadow bounds without retaining eight
  // transformed corners and a JS instance object for every copy.
  // The groups that reflect what's round them, in the order they're drawn: each hides its own
  // rows, and those of the groups inside it, from what it sees, from the middle of their box. A
  // group that says it reflects the sky, inside one, is still part of it, hidden from what it sees.
  const captures: Array<{
    readonly origin: V.Vec
    last: number
    reflects: boolean
    bounce: boolean
    readonly low: [number, number, number]
    readonly high: [number, number, number]
  }> = []
  const reflecting: Array<number> = []
  const reflect: Frame["reflect"] = (matrix, draw) => {
    const index = captures.length
    const capture = {
      origin: M.point(matrix, [0, 0, 0]),
      last: index,
      reflects: false,
      bounce: false,
      low: [Infinity, Infinity, Infinity] as [number, number, number],
      high: [-Infinity, -Infinity, -Infinity] as [number, number, number],
    }
    captures.push(capture)
    reflecting.push(index)
    draw()
    reflecting.pop()
    capture.last = captures.length - 1
    const outer = captures[reflecting.at(-1) ?? -1]
    if (outer !== undefined) {
      for (const axis of [0, 1, 2] as const) {
        outer.low[axis] = Math.min(outer.low[axis], capture.low[axis])
        outer.high[axis] = Math.max(outer.high[axis], capture.high[axis])
      }
    }
  }
  const detail = Detail.choosing()
  const place: Frame["place"] = (placed, matrix, piece, shadowed, clear, surroundings, bounce, spriteDepth) => {
    // Only the views that chose its level draw it, and only the camera's choice casts shadows.
    const views = detail.mask
    const casts = shadowed && (views === 0 || (views & 1) !== 0)
    let row =
      views === 0
        ? placed
        : { ...placed, views, flags: casts ? placed.flags : placed.flags & ~InstanceFlags.castsShadow }
    const within = reflecting.at(-1)
    const capture = captures[within ?? -1]
    if (within !== undefined && capture !== undefined) {
      // Its toon bands, under 16; 16 times one more than the group it's part of, which leaves
      // it out of what it sees; 512 when it reflects the sky all the same; and 1024 when it's lit
      // by what the group sees, as scene.wgsl reads them.
      const sky = surroundings ? 0 : 512
      row = { ...row, toon: placed.toon + 16 * (within + 1) + sky + (bounce ? 1024 : 0) }
      capture.reflects ||= surroundings
      capture.bounce ||= bounce
      for (const local of piece.corners) {
        const corner = M.point(matrix, local)
        for (const axis of [0, 1, 2] as const) {
          capture.low[axis] = Math.min(capture.low[axis], corner[axis])
          capture.high[axis] = Math.max(capture.high[axis], corner[axis])
        }
      }
    }
    if (casts) casters++
    receives ||= (placed.unlit & 3) === 0
    let cx = 0,
      cy = 0,
      cz = 0
    if (!view.perspective || fit.length > 0 || sunShadow !== undefined || clear) {
      // A sprite lies in each view's own image plane. Only local Z displacement
      // can change its depth. Its unrotated corners would clip a narrow sprite
      // seen from the side and overestimate the depth of a wide one.
      const corners = spriteDepth === undefined ? piece.corners : origin
      const radius = spriteDepth ?? 0
      for (const local of corners) {
        const corner = M.point(matrix, local)
        if (clear) {
          cx += corner[0] / corners.length
          cy += corner[1] / corners.length
          cz += corner[2] / corners.length
        }
        if (!view.perspective) {
          const z = V.dot(V.subtract(corner, eye), forward)
          near = Math.min(near, z - radius)
          far = Math.max(far, z + radius)
        }
        for (const pass of fit) {
          const distance = V.dot(V.subtract(corner, pass.view.eye), pass.view.forward)
          pass.near = Math.min(pass.near, distance - radius)
          pass.far = Math.max(pass.far, distance + radius)
        }
        if (sunShadow === undefined) continue
        const d = -V.dot(corner, toward)
        // The light can see the whole card edge-on. Bound all camera orientations.
        const reach =
          spriteDepth === undefined
            ? 0
            : Math.hypot(...V.subtract(M.point(matrix, piece.corners[0] ?? [0, 0, 0]), corner))
        nearest = Math.min(nearest, d - reach)
        farthest = Math.max(farthest, d + reach)
        if (!casts) continue
        const [u, v] = [V.dot(corner, across), V.dot(corner, upward)]
        left = Math.min(left, u)
        rightmost = Math.max(rightmost, u)
        bottom = Math.min(bottom, v)
        top = Math.max(top, v)
      }
    }
    if (clear) {
      const index = count - 1 - transparent.length
      writeInstance(rows, index, row)
      transparent.push({ index, center: [cx, cy, cz], depth: V.dot(V.subtract([cx, cy, cz], eye), forward) })
    } else writeInstance(rows, written++, row)
  }
  const frame: Frame = {
    ...Computes.work(),
    buffers: meshes.clouds,
    palette,
    place,
    shaders,
    graph,
    eye,
    reflect,
    detail,
  }
  const plan = retained === undefined ? prepare(world.things, meshes, pictures, frame, `${prefix}things`) : undefined
  world.post?.forEach((call, index) => {
    bindShader(call, undefined, pictures, frame, -1, `${prefix}post[${index}]`, "post")
  })
  const ordered = graph.order()
  if (Result.isFailure(ordered)) throw ordered.failure
  const cameras = ordered.success.map((node) => {
    const { pass } = node
    const selected = pass.camera
      ? cameraFor(pass.camera, models, prefix + "passes." + pass.name + ".")
      : Result.succeed(camera)
    if (Result.isFailure(selected)) throw selected.failure
    const view = Pass.viewpoint(pass, selected.success, width / height, node.displacement)
    return { node, camera: selected.success, view, near: Infinity, far: -Infinity }
  })
  const fit = cameras.filter((p) => !p.view.perspective)
  // Each view chooses the levels of detail it draws by what it sees: the camera, then each pass.
  detail.seen = [view, ...cameras.map((pass) => pass.view)]
  if (detail.used && detail.seen.length > Detail.views) {
    throw invalid(
      `${prefix}passes`,
      "shader",
      cameras[Detail.views - 1]?.node.pass.name ?? "",
      `A world with h.detail chooses levels for the camera and at most ${Detail.views - 1} passes; this one has ${cameras.length}. Draw fewer passes, or keep the part with levels out of the world that needs them`,
    )
  }
  const count = plan?.count ?? 0
  checkRows(count, 2)
  const rows = retained?.rows ?? new Float32Array(count * INSTANCE_FLOATS)
  plan?.draw(M.identity, Groups.unchanged)
  checkRows(Math.max(transparent.length, written, casters), 1)
  if (transparent.length > 0) {
    // Rows for transparent surfaces grow from the end. Sort only their indices,
    // then copy the packed data once in camera order, stable for equal depths.
    transparent.sort((a, b) => b.depth - a.depth)
    const ordered = new Float32Array(transparent.length * INSTANCE_FLOATS)
    transparent.forEach(({ index }, i) =>
      ordered.set(rows.subarray(index * INSTANCE_FLOATS, (index + 1) * INSTANCE_FLOATS), i * INSTANCE_FLOATS),
    )
    rows.set(ordered, written * INSTANCE_FLOATS)
    written += transparent.length
  }

  // Fog can receive a shadow even when every mesh has opted out.
  const needed = (scatter: number | undefined) =>
    casters > 0 && (receives || (world.fog?.scatter !== undefined && scatter !== 0 && world.fog.scatter.strength !== 0))
  if (sunShadow !== undefined && needed(light?.scatter)) {
    const softness = sunShadow.softness ?? 0.05
    if (Number.isFinite(left)) {
      const extent = Math.max(rightmost - left, top - bottom, 1e-6)
      const full = extent + 2 * (extent * 0.02 + softness)
      const [cu, cv] = [(left + rightmost) / 2, (bottom + top) / 2]
      const size = sunShadow.resolution ?? Math.min(4096, Math.max(1024, 2 * Math.max(width, height)))
      const texel = full / size
      const margin = 0.01 * (farthest - nearest) + 1e-3
      const depth = farthest - nearest + 2 * margin
      const start = nearest - margin
      shadow = {
        viewProj: columns([
          [...across.map((value) => (value * 2) / full), (-cu * 2) / full],
          [...upward.map((value) => (value * 2) / full), (-cv * 2) / full],
          [...toward.map((value) => -value / depth), -start / depth],
          [0, 0, 0, 1],
        ]),
        texel,
        intensity: sunShadow.intensity,
        bias: sunShadow.bias,
        normalBias: sunShadow.normalBias ?? texel * 1.5,
        radius: softness / texel,
        size,
        depth,
      }
    }
  }
  // Each shadowed lamp supplies one or six views. The renderer packs them at the requested resolution.
  // Rectangle lights go to the shaders by their middle and two half sides, their face toward the
  // side right × top points to: what `facing` makes, aimed at the target.
  const areaLights: Array<WorldSettings["areaLights"][number]> = []
  const lamps: Array<PointLight | SpotLight> = []
  for (const lamp of world.lights ?? []) {
    if (lamp.kind !== "rectArea") {
      lamps.push(lamp)
      continue
    }
    const panel = Area.panelOf(lamp)
    const radiance = Area.radianceOf(lamp, panel)
    const [red, green, blue] = M.linear(lamp.color)
    areaLights.push({
      center: panel.center,
      right: panel.right,
      top: panel.top,
      shadow: panel.shadow,
      color: [red * radiance, green * radiance, blue * radiance],
      scatter: lamp.scatter ?? 1,
    })
  }
  const lights = lamps.map((lamp): WorldSettings["lights"][number] => {
    const [red, green, blue] = M.linear(lamp.color)
    const intensity = lamp.intensity ?? 1
    const color: V.Vec = [red * intensity, green * intensity, blue * intensity]
    const options =
      color.some((channel) => channel > 0) && needed(lamp.scatter)
        ? Shadows.settings(lamp.shadow, lamp.kind)
        : undefined
    const map =
      options && options.intensity > 0
        ? {
            size: options.resolution ?? 2048,
            intensity: options.intensity,
            bias: options.bias,
            normalBias: options.normalBias ?? null,
            softness: options.softness ?? null,
          }
        : undefined
    if (lamp.kind === "point") {
      // Scale down with small lamps, but keep nearby casters even at long ranges.
      const near = Math.min(0.05, lamp.range / 4096)
      return {
        spot: false,
        directional: false,
        photometric: false,
        position: lamp.position,
        direction: [0, -1, 0],
        color,
        range: lamp.range,
        cosOuter: -1,
        cosInner: -1,
        // Leave a border around each 90° face for the shadow filter at the seams.
        shadow: map
          ? { ...map, views: pointFaces.map((face) => lampView(lamp.position, face, 0.99, near, lamp.range)) }
          : null,
        scatter: lamp.scatter ?? 1,
      }
    }
    const direction = V.unit(V.subtract(lamp.target ?? [0, 0, 0], lamp.position))
    const half = (lamp.angle * Math.PI) / 360
    const softness = lamp.softness ?? 0.2
    const scale = 1 / Math.tan(Math.min(half * 1.05, Math.PI / 2 - 0.01))
    return {
      spot: true,
      directional: false,
      photometric: false,
      position: lamp.position,
      direction,
      color,
      range: lamp.range,
      cosOuter: Math.cos(half),
      cosInner: Math.cos(half * (1 - softness)),
      shadow: map
        ? { ...map, views: [lampView(lamp.position, direction, scale, Math.min(0.05, lamp.range / 2), lamp.range)] }
        : null,
      scatter: lamp.scatter ?? 1,
    }
  })
  if (world.importedLights?.length) {
    const selectedLights = lampsFor(world, models, prefix)
    if (Result.isFailure(selectedLights)) throw selectedLights.failure
    for (const lamp of selectedLights.success) {
      // The shader measures diffuse light after Lambert's 1/π term.
      const power = lamp.intensity / Math.PI
      lights.push({
        spot: lamp.kind === "spot",
        directional: lamp.kind === "directional",
        photometric: true,
        color: Groups.tinted(lamp.color, [power, power, power]),
        direction: lamp.direction,
        position: lamp.position,
        range: lamp.kind === "directional" ? 0 : (lamp.range ?? 0),
        cosOuter: lamp.kind === "spot" ? Math.cos((lamp.outer * Math.PI) / 180) : -1,
        cosInner: lamp.kind === "spot" ? Math.cos((lamp.inner * Math.PI) / 180) : -1,
        shadow: null,
        scatter: 1,
      })
    }
  }
  // Where the sun is in the picture, for its rays: far along the light, from the camera.
  const mainLens = lens(camera, view, width, height, near, far)
  const [sx, sy] = mainLens.projection
  let rays: WorldSettings["rays"] = null
  if (world.rays !== undefined) {
    const far: V.Vec = view.perspective ? toward : [0, 0, 0]
    const [vx, vy, vz] = [V.dot(far, right), V.dot(far, up), V.dot(far, forward)]
    const visible = view.perspective && vz > 0.05
    rays = {
      strength: world.rays.strength ?? 0.6,
      decay: world.rays.decay ?? 0.97,
      sun: visible ? [0.5 + (vx * sx) / vz / 2, 0.5 - (vy * sy) / vz / 2] : [0.5, 0.5],
      visible,
    }
  }
  // A blur of 0 is all sharp, as no focus is.
  const focus = camera.focus?.blur === 0 ? undefined : camera.focus
  const blur = focus === undefined ? 0 : focus.blur * height
  const skyDrawn = world.sky?.kind === "gradient" ? world.sky : undefined
  const sunSize = ((skyDrawn?.sun?.size ?? 1.5) * Math.PI) / 360
  let picture: WorldSettings["picture"] = null
  if (pictured !== undefined) {
    const index = pictures.panoramas.get(pictured.panorama)
    if (index === undefined) {
      throw invalid(
        `${prefix}sky`,
        "panorama",
        pictured.panorama,
        `No panorama is named "${pictured.panorama}"; ${holding(pictures.panoramas.keys(), "panoramas")}`,
      )
    }
    // A direction of the world as one of the picture: the picture's turn, undone.
    const turn = M.affine({ rotation: pictured.rotation ?? [0, 0, 0] })
    picture = {
      index,
      strength: pictured.strength ?? 1,
      turn: [0, 4, 8, 1, 5, 9, 2, 6, 10].map((at) => turn[at] ?? 0),
      // The angle a pixel covers at the middle of the frame; a camera without perspective sees the
      // sky in one direction everywhere.
      pixel: view.perspective ? 1 / (view.scale * height) : 0,
      blur: pictured.blur ?? 0,
      shown: pictured.shown ?? true,
    }
  }
  const settings: WorldSettings = {
    shaders,
    computes: frame.computes,
    densities: Array.from(frame.densities),
    simulations: frame.simulations,
    packs: frame.packs,
    isosurfaces: Array.from(frame.isosurfaces.values(), ({ job }) => job),
    copies: frame.copies,
    antialias: world.antialias ?? true,
    ...mainLens,
    // Secondary views share the same posed bounds, including deformation and per-surface offsets.
    clearCenters:
      (cameras.length > 0 || captures.length > 0) && transparent.length > 1
        ? transparent.map(({ center }) => center)
        : [],
    passes: cameras.map(({ node, camera, view, near, far }, index) => {
      const { pass, outputs } = node
      // Keep focal length in pixels. All mirror views use the main camera,
      // so the native side can recover the exact integer extent from the scales.
      const w = width + 2 * Math.ceil((view.margin?.horizontal ?? 0) * height)
      const h = height + 2 * Math.ceil((view.margin?.vertical ?? 0) * height)
      if (view.margin && !(Math.max(w, h) <= 8192)) {
        throw invalid(
          prefix + "passes." + pass.name,
          "camera",
          pass.name,
          `Planar reflection needs ${w}×${h} pixels, limit 8192 per side. Move the camera farther away or reduce maxDisplacement.`,
        )
      }
      const fitted = h === height ? view : { ...view, scale: (view.scale * height) / h }
      return {
        ...lens(camera, fitted, w, h, near, far),
        name: pass.name,
        views: 2 ** (index + 1),
        mirrored: view.mirrored,
        planar: node.displacement !== undefined,
        clip: view.clip,
        exclude: pass.exclude.map((name) => graph.layer(name)),
        readers: graph.omitted(node),
        outputs: Array.from(outputs.values()),
      }
    }),
    light: {
      toward,
      // Under a picture there's no share: the picture lights at its strength, the sun at its whole.
      ambient: !sunless && pictured === undefined ? (light?.ambient ?? 0.07) : 0,
      sun,
      sky: M.linear(sky),
      ground: M.linear(light?.ground ?? sky),
      scatter: light?.scatter ?? 1,
    },
    shadow,
    lights,
    areaLights,
    sky:
      skyDrawn === undefined
        ? null
        : {
            zenith: M.linear(skyDrawn.zenith ?? "#5B8FE6"),
            horizon: M.linear(skyDrawn.horizon ?? "#D6E6FF"),
            below: M.linear(skyDrawn.ground ?? "#9AA3AD"),
            sunRadius: Math.cos(sunSize),
            glow: skyDrawn.sun?.glow ?? 1,
            shown: skyDrawn.shown ?? true,
          },
    picture,
    fog:
      world.fog === undefined
        ? null
        : {
            color: M.linear(world.fog.color),
            near: world.fog.near,
            far: world.fog.far,
            base: world.fog.height?.base ?? 0,
            falloff: world.fog.height?.falloff ?? 0,
            scatter: world.fog.scatter === undefined ? 0 : (world.fog.scatter.strength ?? 1),
            forward: world.fog.scatter?.forward ?? 0.2,
          },
    occlusion:
      world.occlusion === undefined
        ? null
        : { radius: world.occlusion.radius, strength: world.occlusion.strength ?? 1 },
    focus:
      focus === undefined
        ? null
        : {
            distance: focus.distance ?? Math.max(1e-3, V.dot(V.subtract(camera.target ?? [0, 0, 0], eye), forward)),
            blur,
            widest: Math.min(blur * 3, height * 0.08),
          },
    background: world.background === undefined ? null : M.linear(world.background),
    bloom:
      world.bloom === undefined
        ? null
        : {
            strength: world.bloom.strength ?? 0.8,
            threshold: world.bloom.threshold ?? 0.9,
            radius: world.bloom.radius ?? 24,
          },
    outline:
      world.outline === undefined
        ? null
        : {
            color: M.linear(world.outline.color ?? "#000000"),
            width: world.outline.width ?? 2,
            depth: world.outline.depth ?? 0.05,
            normal: world.outline.normal ?? 0.4,
          },
    rays,
    captures: captures.map(({ origin, last, low, high, reflects, bounce }, index) => ({
      center: low[0] <= high[0] ? [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, (low[2] + high[2]) / 2] : origin,
      // Reversed depth has no finite far plane. Keep the near clip relative to the
      // visible group so a miniature sees the same surroundings as a full-size model.
      near:
        low[0] <= high[0]
          ? Math.max(1e-12, 1e-5 * Math.max(high[0] - low[0], high[1] - low[1], high[2] - low[2]))
          : 1e-12,
      hides: [index, last],
      reflects,
      bounce,
    })),
    // A face of each capture a square power of two: about half the picture's height on a side
    // for sharp reflections; for light alone, as many texels as its patches read.
    captureSize: captures.some(({ reflects }) => reflects)
      ? 2 ** Math.min(9, Math.max(6, Math.round(Math.log2(height / 2))))
      : 128,
    tone: world.tone === undefined ? 0 : world.tone === "agx" ? 1 : 2,
    exposure: world.exposure ?? 0,
  }
  return {
    json: JSON.stringify(settings),
    rows: retained?.rows ?? rows.subarray(0, written * INSTANCE_FLOATS),
    palette: Float32Array.from(palette),
    ...(frame.attributes.size ? { attributes: Computes.columnsOf(frame) } : {}),
  }
}

/** A picture a source holds, with whether its texels are kept square. */
export interface StoredTexture {
  readonly texture: Texture
  readonly pixelated: boolean
}

/**
 * Gets a source's meshes and textures onto the GPU, and returns how it draws a world, or the
 * average of its exposures, into a canvas, with the frame's own textures, its inputs, by name.
 * `held` are the pictures their surfaces hold, decoded, and `panoramas` its pictures of all round,
 * of linear light.
 */
export const stage = Effect.fnUntraced(function* (
  gpu: Gpu["Service"],
  source: string,
  meshes: Readonly<Record<string, Mesh>>,
  textures: Readonly<Record<string, StoredTexture>>,
  normalMaps: Readonly<Record<string, StoredTexture>>,
  held: ReadonlyMap<Uint8Array, Texture>,
  panoramas: Readonly<Record<string, Panorama>>,
  instances: WeakMap<object, Instances>,
  roles: Readonly<Record<string, "texture" | "normalMap">> = {},
  fields: ReadonlyArray<Registered> = [],
  shaders: ReadonlyMap<string, Definition> = new Map(),
  clouds?: WeakMap<object, Clouds.Buffers>,
) {
  const failed = failedSource(source)
  const staging = yield* gpu.stage.pipe(Effect.mapError(failed))
  let statics = 0
  // Pictures hold colors; a finish and a normal map hold numbers.
  const add = (texture: Texture, color = true, pixelated = false) =>
    staging.addTexture(texture, pixelated, color).pipe(
      Effect.tap((index) =>
        Effect.sync(() => {
          statics = index + 1
        }),
      ),
      Effect.mapError(failed),
    )
  const pictures = new Map<string, number>()
  const reliefs = new Map<string, number>()
  const allRound = new Map<string, number>()
  // A surface's coat, film, anisotropy and sheen maps, each channel from its own picture, in the
  // layers of one GPU texture: once for every surface that reads the same pictures.
  const layered = new Map<string, number>()
  const pictureIds = new Map<Uint8Array, number>()
  const uploadLayers = Effect.fnUntraced(function* (run: Run) {
    const sources = {
      coat: run.coatMap,
      coatRoughness: run.coatRoughnessMap,
      iridescence: run.iridescenceMap,
      iridescenceThickness: run.iridescenceThicknessMap,
      anisotropy: run.anisotropyMap,
      sheenColor: run.sheenColorMap,
      sheenRoughness: run.sheenRoughnessMap,
      transmission: run.transmissionMap,
      thickness: run.thicknessMap,
    }
    const named = Object.values(sources)
    if (named.every((bytes) => bytes === undefined) || staging.addLayers === undefined) return -1
    const key = named
      .map((bytes) => {
        if (bytes === undefined) return "-"
        const id = pictureIds.get(bytes) ?? pictureIds.size
        pictureIds.set(bytes, id)
        return id
      })
      .join(",")
    const known = layered.get(key)
    if (known !== undefined) return known
    const maps = Layers.layerMaps(Record.map(sources, (bytes) => (bytes === undefined ? undefined : held.get(bytes))))
    if (maps === undefined) return -1
    const index = yield* staging.addLayers(maps).pipe(Effect.mapError(failed))
    layered.set(key, index)
    return index
  })
  // Each picture a surface holds once, however many surfaces read it, as colors or as numbers.
  const uploaded = { color: new Map<Uint8Array, number>(), data: new Map<Uint8Array, number>() }
  const upload = Effect.fnUntraced(function* (bytes: Uint8Array | undefined, holds: "color" | "data") {
    const decoded = bytes === undefined ? undefined : held.get(bytes)
    if (bytes === undefined || decoded === undefined) return -1
    const index = uploaded[holds].get(bytes) ?? (yield* add(decoded, holds === "color"))
    uploaded[holds].set(bytes, index)
    return index
  })
  // A surface's roughness and metalness maps, read from one picture, its green and its blue: the
  // picture they share, as a glTF material's metallic-roughness texture is, or the one it has, or,
  // when they're two, one made of the roughness map's green and the metalness map's blue.
  const paired = new Map<Uint8Array, Map<Uint8Array, number>>()
  const uploadFinish = Effect.fnUntraced(function* (
    roughness: Uint8Array | undefined,
    metalness: Uint8Array | undefined,
  ) {
    if (roughness === undefined || metalness === undefined || roughness === metalness) {
      return yield* upload(roughness ?? metalness, "data")
    }
    const [green, blue] = [held.get(roughness), held.get(metalness)]
    if (green === undefined || blue === undefined) return -1
    const known = paired.get(roughness)?.get(metalness)
    if (known !== undefined) return known
    const { width, height } = packedGrid(green, blue)
    // The channel of a picture at this one's pixel, the nearest of its own.
    const read = (picture: Texture, x: number, y: number, channel: number) => {
      const column = Math.min(picture.width - 1, Math.floor(((x + 0.5) * picture.width) / width))
      const row = Math.min(picture.height - 1, Math.floor(((y + 0.5) * picture.height) / height))
      return picture.rgba[(row * picture.width + column) * 4 + channel] ?? 0
    }
    const rgba = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = (y * width + x) * 4
        rgba[at + 1] = read(green, x, y, 1)
        rgba[at + 2] = read(blue, x, y, 2)
        rgba[at + 3] = 255
      }
    }
    const index = yield* add({ width, height, rgba }, false)
    paired.set(roughness, (paired.get(roughness) ?? new Map<Uint8Array, number>()).set(metalness, index))
    return index
  })
  const uploadMesh = Effect.fnUntraced(function* (name: string, mesh: Mesh, shape?: Shape) {
    const marker = Facing.marker(shape)
    const runs = runsOf(mesh)
    if (Result.isFailure(runs)) {
      const cause = new SpaceError({ reason: new InvalidSurfacesError({ issue: runs.failure }) })
      return yield* new Pixels.SourceError({ source, reason: new PartUnreadableError({ part: name, cause }) })
    }
    // A skinned surface can be bent anywhere its skeleton reaches: it keeps the whole mesh's box.
    const whole = cornersOf(mesh)
    const pieces: Array<Piece> = []
    // Every surface's name, a surface of no triangles included: a glTF part its cutout hides
    // everywhere is still there for `materials` to name.
    const names = new Set(mesh.surfaces?.flatMap(({ name }) => (name === undefined ? [] : [name])))
    const shared = new Map<Mesh, { readonly index: number; readonly surface: Parameters<typeof staging.addMesh>[2] }>()
    let rest: ReturnType<typeof restOf> | undefined
    const modelRest = () => (rest ??= restOf(mesh))
    const restPose = mesh.scene === undefined ? undefined : Result.getOrThrow(pose(mesh, {}, name)).nodes
    // Keep original vertex indices local to each morphed primitive, even
    // when its joint palette is shared by the whole character.
    const scene = mesh.scene
    const mixed = scene?.parts.some((part) => part.morph !== undefined)
    const locals = scene?.parts.map(({ local, node, morph, from, to }): Geometry | undefined => {
      const placed = restPose?.[node]
      if (placed === undefined) return undefined
      let localRest: ReturnType<typeof restOf> | undefined
      if (local === undefined) {
        if (!mixed || !scene.skin) return undefined
        // A field on an unchanged part must not sample the whole character
        // again, including the unmorphed vertices of a neighbouring part.
        if (!morph) {
          const rows: Array<number> = []
          const part = pieceOf(mesh, { from, to }, rows)
          return {
            mesh: part,
            gather: gatherColumns(rows),
            rest: () => (localRest ??= restOf(part, scene.fit, modelRest().bounds)),
          }
        }
        const { geometry, firstVertex } = morph
        const start = firstVertex * 4
        const end = start + (geometry.base.positions.length / 3) * 4
        const skin = {
          ...scene.skin,
          joints: scene.skin.joints.subarray(start, end),
          weights: scene.skin.weights.subarray(start, end),
        }
        const part = { ...geometry.base, scene: { ...scene, skin } }
        return { mesh: part, morph: geometry, rest: () => (localRest ??= restOf(part, scene.fit, modelRest().bounds)) }
      }
      return {
        mesh: local,
        ...(morph ? { morph: morph.geometry } : {}),
        rest: () =>
          (localRest ??= restOf(
            local,
            localPlacement(mesh, placed.matrix),
            modelRest().bounds,
            placed.deformationAxes === undefined ? undefined : localPlacement(mesh, placed.deformationAxes),
          )),
      }
    })
    // A dynamic surface owns one material even when the current field crosses nowhere.
    const surfaces = shape?.kind === "isosurface" ? [{ from: 0, to: 0 }] : runs.success
    for (const run of surfaces) {
      const part = run.part === undefined ? undefined : mesh.scene?.parts[run.part]
      const geometry = run.part === undefined ? undefined : locals?.[run.part]
      const local = geometry?.mesh
      const original: Array<number> = []
      const piece =
        local === undefined || part === undefined
          ? pieceOf(mesh, run, original)
          : pieceOf(local, { from: run.from - part.from, to: run.to - part.from }, original)
      // The source refused a picture with no texture coordinates to be laid by.
      const texture = yield* upload(run.image, "color")
      const finish = yield* uploadFinish(run.roughnessMap, run.metalnessMap)
      const normalMap = yield* upload(run.normalMap, "data")
      const glowMap = yield* upload(run.glowMap, "color")
      const layers = yield* uploadLayers(run)
      // Keep the channels independent when only one map is present or a film overrides one.
      const coat = run.coatMap === undefined ? -1 : layers
      const coatRoughness = run.coatRoughnessMap === undefined ? -1 : layers
      // Tangents are made for every mesh with texture coordinates and none of its own: any frame's
      // own texture input can become a thing's normal map, so which meshes will need them isn't known here.
      const makeTangents = piece.uvs !== undefined && piece.tangents === undefined
      // An opaque surface reads no alpha, which a cutoff of 0 says; a blended one reads it all, and
      // its shadow is cut where it's mostly clear.
      const alpha = run.alpha ?? { cutoff: 0.5 }
      // Glowing in a picture's colors with no color said is glowing in them as they are.
      const glow = run.glow ?? (glowMap >= 0 ? ([1, 1, 1] as const) : undefined)
      const surface = {
        finish,
        glowMap,
        layers,
        cutoff: alpha === "opaque" ? 0 : alpha === "blend" ? 0.5 : alpha.cutoff,
        blend: marker !== 0 || alpha === "blend",
        glow,
      }
      const prior = shared.get(piece)
      const index =
        prior !== undefined && Equal.equals(prior.surface, surface)
          ? prior.index
          : yield* staging
              .addMesh(interleave(piece, original, marker), piece.triangles, surface, makeTangents)
              .pipe(Effect.mapError(failed))
      if (piece === local) shared.set(piece, { index, surface })
      const corners = local !== undefined || mesh.scene?.skin === undefined ? cornersOf(piece) : whole
      const pictured =
        (finish >= 0 && run.roughnessMap !== undefined ? Finish.roughness : 0) |
        (finish >= 0 && run.metalnessMap !== undefined ? Finish.metalness : 0) |
        (coat >= 0 ? Finish.coat : 0) |
        (coatRoughness >= 0 ? Finish.coatRoughness : 0)
      // Rigid glTF occurrences share local positions. The first corner survives
      // winding reversal and tells us where this occurrence starts in the flat mesh.
      const firstVertex =
        !local || !part || geometry?.gather
          ? 0
          : (part.morph?.firstVertex ?? (mesh.triangles[part.from * 3] ?? 0) - (local.triangles[0] ?? 0))
      const entry: Piece = {
        firstVertex,
        ...(part === undefined ? {} : { node: part.node }),
        ...(geometry === undefined ? {} : { local: geometry }),
        vertices:
          piece === local || piece === mesh || (local === undefined && mesh.scene?.skin !== undefined)
            ? undefined
            : original,
        index,
        corners,
        texture,
        pictured,
        layerMaps: layers < 0 ? 0 : Layers.mapsOf(run),
        own: run,
        ...(run.thicknessTransform === undefined ? {} : { thicknessTransform: run.thicknessTransform }),
        normalMap,
        blend: alpha === "blend",
        glows: glow !== undefined,
        baseColor: run.baseColor ?? [1, 1, 1],
        ...(run.name === undefined ? {} : { name: run.name }),
        ...(run.material === undefined ? {} : { material: run.material }),
      }
      pieces.push(entry)
    }
    return { mesh, pieces, names, fields, rest: modelRest, restPose }
  })
  const namedMeshes = new Map<string, Staged>()
  const programs = new Map<string, { readonly index: number; readonly definition: Definition }>()
  const sync = Effect.fnUntraced(function* () {
    for (const [name, definition] of shaders) {
      if (programs.has(name)) continue
      const problem = (report: string, cause?: unknown) =>
        new Pixels.SourceError({ source, reason: new Pixels.ShaderCompileError({ shader: name, report, cause }) })
      if (!staging.addShader) return yield* problem(name + ": This GPU adapter doesn't support Space.shader")
      const index = yield* staging
        .addShader(JSON.stringify(definition))
        .pipe(Effect.mapError((cause) => problem(cause.message, cause)))
      programs.set(name, { index, definition })
    }
    for (const [name, { texture, pixelated }] of Object.entries(textures)) {
      if (!pictures.has(name)) pictures.set(name, yield* add(texture, true, pixelated))
    }
    for (const [name, { texture, pixelated }] of Object.entries(normalMaps)) {
      if (!reliefs.has(name)) reliefs.set(name, yield* add(texture, false, pixelated))
    }
    for (const [name, { width, height, rgb }] of Object.entries(panoramas)) {
      if (!allRound.has(name)) {
        allRound.set(name, yield* staging.addPanorama(width, height, rgb).pipe(Effect.mapError(failed)))
      }
    }
    for (const [name, mesh] of Object.entries(meshes)) {
      if (!namedMeshes.has(name)) namedMeshes.set(name, yield* uploadMesh(name, mesh))
    }
  })
  yield* sync()
  const shapes = new Map<string, Staged>()
  const staged: Meshes = {
    get: (value) => (typeof value === "string" ? namedMeshes.get(value) : shapes.get(Facing.shapeKey(value))),
    keys: () => namedMeshes.keys(),
  }
  const nativeStage = nativeStages.get(staging)
  const surfaces = new WeakMap<Instances["base"], Surfaces | null>()
  const retained = (world: World<string, string>, used: Pictures, graph: Pass.Graph) => {
    // Orthographic depth and sun shadows depend on the transformed bounds. Frame textures
    // have their own numbering and usage checks, and must be resolved on each draw.
    if (nativeStage === undefined || used.inputs.size !== 0) {
      return undefined
    }
    // A post effect can introduce an orthographic camera even on a perspective shot.
    // Imported cameras also need their projection resolved before we can skip the bounds.
    if (
      world.post?.some(
        (call) =>
          call.passes &&
          Object.values(call.passes).some(
            ({ pass: { camera } }) => camera !== undefined && camera.projection?.kind !== "perspective",
          ),
      )
    ) {
      return undefined
    }
    const frame = instances.get(world)
    if (frame === undefined) return undefined
    let held = surfaces.get(frame.base)
    if (held === undefined) {
      held = surfacesOf(frame.base, staged, used, nativeStage.retain)
      surfaces.set(frame.base, held)
    }
    if (held === null) return undefined
    // Reuse the exact layer indices written into the retained instance rows.
    if (world.post?.length) for (const [name, id] of held.layers) graph.layers.set(name, id)
    return frame.moved.length === 0 ? held : { ...held, rows: held.place(placements(frame)) }
  }
  const prepareFrame = Effect.fnUntraced(function* (
    canvas: Pick<Pixels.Canvas, "width" | "height">,
    shot: Shot,
    inputNames: ReadonlyArray<string>,
  ) {
    // The frame's own textures come after the source's, numbered on from them.
    const named = new Map(pictures)
    const drawn = new Map<string, number>()
    for (const [index, name] of inputNames.entries()) {
      if (pictures.has(name) || reliefs.has(name)) {
        return yield* new Pixels.SourceError({
          source,
          reason: new Pixels.InvalidParamsError({
            issue: `The drawing "${name}" has the same name as a stored texture or normal map. Give it a separate name.`,
          }),
        })
      }
      named.set(name, statics + index)
      drawn.set(name, statics + index)
    }
    const used: Pictures = {
      programs,
      textures: named,
      normalMaps: reliefs,
      panoramas: allRound,
      inputs: drawn,
      uses: new Map(Object.entries(roles)),
    }
    const buffers = clouds?.get(shot)
    const meshesForShot = buffers === undefined ? staged : { ...staged, clouds: buffers }
    const draw = (world: World<string, string>, prefix: string) =>
      frameOf(world, canvas.width, canvas.height, meshesForShot, used, prefix, retained)
    const frames = yield* Effect.try({
      try: () =>
        "exposures" in shot
          ? shot.exposures.map((world, index) => draw(world, `exposures[${index}].`))
          : [draw(shot, "")],
      // A part the frame named wrong is its own reason, which says what to change; anything else is a bug.
      catch: (cause) =>
        new Pixels.SourceError({
          source,
          reason: isInvalidPart(cause) ? cause : new Pixels.DrawFailedError({ cause }),
        }),
    })
    // Each of the frame's own pictures holds colors, unless its things lay it as a normal map,
    // and blends its texels, unless the surface it's drawn for keeps them square.
    const textures = inputNames.map((name) => ({
      color: used.uses.get(name) !== "normalMap",
      pixelated: drawnPixelated(name),
    }))
    return { frames, textures }
  })
  return {
    shapes,
    sync,
    upload: Effect.fnUntraced(function* (key: string, mesh: Mesh, shape: Shape) {
      shapes.set(key, yield* uploadMesh(key, mesh, shape))
    }),
    fill: (canvas: Pixels.Canvas, shot: Shot, inputs: Pixels.Inputs) => {
      const entries = [...inputs.entries()]
      return prepareFrame(
        canvas,
        shot,
        entries.map(([name]) => name),
      ).pipe(
        Effect.flatMap(({ frames, textures }) =>
          staging
            .render(
              canvas,
              frames,
              entries.map(([, input], index) => ({
                canvas: input,
                color: textures[index]?.color ?? true,
                pixelated: textures[index]?.pixelated ?? false,
              })),
            )
            .pipe(Effect.mapError(failed)),
        ),
      )
    },
    bind:
      nativeStage === undefined
        ? undefined
        : (size: Pick<Pixels.Canvas, "width" | "height">, shot: Shot, inputNames: ReadonlyArray<string>) =>
            prepareFrame(size, shot, inputNames).pipe(
              Effect.map(({ frames, textures }) => ({
                stage: nativeStage.renderer,
                frames,
                textures,
                hasTone:
                  "exposures" in shot
                    ? shot.exposures.some((world) => world.tone !== undefined)
                    : shot.tone !== undefined,
              })),
            ),
  }
})
