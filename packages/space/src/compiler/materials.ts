import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Predicate from "effect/Predicate"
import * as Record from "effect/Record"
import { build } from "@corte/geometry/internal/build"
import { isLevelSet } from "../isosurface.ts"
import { gridSamples } from "../query/distance.ts"
import * as Pass from "../pass.ts"
import { lens } from "../vocabulary.ts"
import { PackedCloud, PointCloud, Resource } from "../engine/resources.ts"
import { type Computed, isComputed, type Run, RunOf } from "../computed.ts"
import type {
  ComputedColumn,
  ComputeRun,
  DataBinding,
  Definition,
  GridBinding,
} from "@corte/core/internal/space-engine"
import { type Edge, type Grid, isGrid, isGrids, isList, isMounted } from "../data.ts"
import { treeError, type ElementNode, fieldsOf, type SceneTreeError } from "@corte/core/internal/view"
import { interpolate, type VertexMap } from "../internal/solids.ts"
import { isCall, mapRole } from "../shader.ts"
import type { Checked } from "../engine/copies.ts"
import { isResource, SampledGrid } from "@corte/core/internal/space-engine"
import type { Copies, VolumeGrid } from "../world.ts"
import type { Surface } from "@corte/core/Space"
import type { DensityPlacement } from "../engine/surfaces.ts"
import type { WorldResources } from "./resources.ts"

const sampled = Schema.is(Schema.instanceOf(SampledGrid))
const volumeGrid = Effect.fnUntraced(function* (refs: WorldResources, field: unknown, here: string) {
  const fail = (issue: string) => treeError("volume.density: " + issue, here)
  if (!sampled(field)) return yield* fail("give a scalar Space.SampledGrid from Space.field.toGrid or Space.density")
  if (field.issue !== undefined) return yield* fail(field.issue)
  const { cells, low, high, values } = field
  if (!isComputed(values) && values.some((n) => !Number.isFinite(n) || n < 0)) {
    return yield* fail("give finite samples of zero or more")
  }
  return {
    cells,
    low,
    high,
    values: isComputed(values) ? yield* captureComputed(refs, values, here) : refs.column(values),
  } satisfies VolumeGrid
})

// Only the exit faces provide coverage. The grid stays in its own coordinates:
// keep the original endpoints even for an asymmetric lattice far from zero.
export const freeVolume = Effect.fnUntraced(function* (
  refs: WorldResources,
  props: ElementNode["props"],
  here: string,
) {
  const { grid: field, medium, ...placement } = props
  if (medium === undefined) {
    return yield* treeError("Call h.volume(grid).medium(medium) before adding it to the scene", here)
  }
  const grid = yield* volumeGrid(refs, field, here)
  const bounds = build({ kind: "box" })
  const positions = bounds.positions.map((x, i) => (x < 0 ? grid.low : grid.high)[i % 3] ?? 0)
  const mesh = yield* refs.ref(
    new Resource({ kind: "mesh", value: { ...bounds, positions, doubleSided: true } }),
    "mesh",
    here,
  )
  return {
    ...placement,
    mesh,
    shadow: false,
    material: { ior: 1, roughness: 0, volume: medium, volumeGrid: { ...grid, free: true } },
  }
})

const painted = Effect.fnUntraced(function* (refs: WorldResources, value: unknown, here: string, vertices?: VertexMap) {
  const paint: Record<string, unknown> = Record.filter(fieldsOf(value), Predicate.isNotUndefined)
  const volume = paint["volume"]
  if (Predicate.hasProperty(volume, "density") && volume.density !== undefined) {
    const { density, ...rest } = volume
    paint["volume"] = rest
    paint["volumeGrid"] = yield* volumeGrid(refs, density, here)
  }
  if (!("texture" in paint || "normalMap" in paint || "shader" in paint)) return paint
  const material = {
    ...paint,
    ...("texture" in paint ? { texture: yield* refs.mapName(paint.texture, "texture", here) } : {}),
    ...("normalMap" in paint ? { normalMap: yield* refs.mapName(paint.normalMap, "normalMap", here) } : {}),
  }
  if (!("shader" in paint) || paint.shader === null) return material
  return { ...material, shader: yield* captureShader(refs, paint.shader, "material", here, vertices) }
})

export const captureShader = Effect.fnUntraced(function* (
  refs: WorldResources,
  call: unknown,
  target: "material" | "post",
  here: string,
  vertices?: VertexMap,
) {
  if (!isCall(call) || call.target !== target) {
    return yield* treeError("Apply a " + target + " shader with its .with(values) method.", here)
  }
  const { program, bindings, maxDisplacement, params, issue } = call
  if (issue !== undefined) return yield* treeError(program.name + ": " + issue, here)
  const name = yield* refs.ref(new Resource({ kind: "shader", value: program }), "shader", here)
  const maps: Array<readonly [string, unknown]> = []
  const passes: Array<readonly [string, unknown]> = []
  for (const [key] of program.camera) {
    const input = bindings?.[key]
    if (Pass.isLayer(input)) {
      maps.push([key, input.name])
    } else if (Pass.isOutput(input)) {
      if (target === "post" && input.pass.mirror === "surface") {
        return yield* treeError(
          program.name + ": Give the mirror an explicit plane. A post effect has no surface.",
          here,
        )
      }
      const { camera, ...rest } = input.pass
      const pass = camera === undefined ? rest : { ...rest, camera: yield* refs.camera(lens(camera), here) }
      passes.push([key, { pass, channel: input.channel, ...(input.layer === undefined ? {} : { layer: input.layer }) }])
      maps.push([key, Pass.label(input)])
    } else {
      return yield* treeError(`${program.name}: give camera.${key} a Space.pass output or a Space.layer`, here)
    }
  }
  const data = yield* captureData(refs, program, bindings ?? {}, here, ({ picture, read, edge }) =>
    Effect.map(refs.mapName(picture, mapRole(read), here), (name) => ({
      kind: "picture" as const,
      picture: name,
      read,
      edge,
    })),
  )
  return {
    name,
    params,
    ...(program.attributes
      ? {
          attributes: yield* Effect.forEach(program.attributes, (field): Effect.Effect<object, SceneTreeError> => {
            const column = call.attributes[field.name]
            if (vertices && field.step === "vertex" && column !== undefined && !isComputed(column)) {
              if (column.length !== vertices.count * field.size) {
                return treeError(
                  `${program.name}: attribute ${field.name} needs ${vertices.count} vertex rows on the original operand, got ${column.length / field.size}`,
                  here,
                )
              }
              return Effect.succeed({ ...field, values: interpolate(vertices, column, field.size) })
            }
            return isComputed(column)
              ? Effect.map(captureComputed(refs, column, here), (computed) => ({ ...field, computed }))
              : Effect.succeed({ ...field, values: column })
          }),
        }
      : {}),
    camera: Object.fromEntries(maps),
    roles: Object.fromEntries(program.camera),
    ...(program.inputs.length ? { data } : {}),
    maxDisplacement,
    ...(passes.length ? { passes: Object.fromEntries(passes) } : {}),
    ...(program.declarations?.length ? { declarations: program.declarations.map((d) => d.name) } : {}),
  }
})

// A run as the world names it, by value: its program registered by name, its arrays held by the
// shot under their content's key, and the runs it reads named the same way.
const captureRun = (refs: WorldResources, run: Run, here: string): Effect.Effect<ComputeRun, SceneTreeError> =>
  Effect.gen(function* () {
    const known = refs.runs.get(run)
    if (known !== undefined) return known
    if (run.issue !== undefined) return yield* treeError(run.program.name + ": " + run.issue, here)
    yield* refs.ref(new Resource({ kind: "shader", value: run.program }), "shader", here)
    const attributes: Record<string, ComputeRun["attributes"][string]> = {}
    for (const { name: key, size } of run.program.attributes ?? []) {
      const column = run.attributes[key]
      if (column === undefined) return yield* treeError(`${run.program.name}: give attributes.${key}`, here)
      attributes[key] = {
        size,
        column: isComputed(column) ? yield* captureComputed(refs, column, here) : refs.column(column),
      }
    }
    const stepped = run.simulation
    const data = yield* runData(refs, run, here)
    const captured: ComputeRun = {
      name: run.program.name,
      params: run.params,
      count: run.count,
      attributes,
      outputs: Object.fromEntries(
        (run.program.compute?.outputs ?? run.program.simulation?.state ?? []).map(({ name: key, size }) => [key, size]),
      ),
      bounds: run.bounds,
      data,
      ...(stepped === undefined
        ? {}
        : {
            simulation: {
              params: refs.column(stepped.table),
              ...(stepped.graph && { graph: stepped.graph }),
              ...(stepped.distanceFields && { distanceFields: stepped.distanceFields }),
              rate: stepped.rate,
              steps: stepped.steps,
              step: stepped.step,
              toward: stepped.toward,
            },
          }),
    }
    refs.runs.set(run, captured)
    return captured
  })
/**
 * What a call gives the inputs its program reads by position, as the world names it: numbers as
 * held arrays or runs' outputs, and, where `picture` names them, pictures as the world's textures.
 */
const captureData = <P>(
  refs: WorldResources,
  program: Definition,
  given: Readonly<Record<string, unknown>>,
  here: string,
  picture: (given: {
    readonly picture: unknown
    readonly read: "color" | "data"
    readonly edge: Edge
  }) => Effect.Effect<P, SceneTreeError>,
): Effect.Effect<Record<string, DataBinding | P>, SceneTreeError> =>
  Effect.gen(function* () {
    const numbers = (values: Float32Array | Computed): Effect.Effect<string | ComputedColumn, SceneTreeError> =>
      isComputed(values) ? captureComputed(refs, values, here) : Effect.succeed(refs.column(values))
    const out: Record<string, DataBinding | P> = {}
    const grid = (value: Grid, edge: Edge): Effect.Effect<GridBinding, SceneTreeError> =>
      Effect.map(numbers(gridSamples(value)), (values) => ({
        kind: "grid" as const,
        cells: value.cells,
        low: value.low,
        high: value.high,
        at: value.at,
        edge,
        values,
      }))
    for (const input of program.inputs) {
      const value = given[input.name]
      if (isList(value)) {
        out[input.name] = { kind: "list", count: value.count, values: yield* numbers(value.values) }
      } else if (isGrid(value) && input.kind === "grid") {
        out[input.name] = yield* grid(value, input.edge)
      } else if (isGrids(value) && input.kind === "grids") {
        const { edge } = input
        out[input.name] = { kind: "grids", grids: yield* Effect.forEach(value.grids, (one) => grid(one, edge)) }
      } else if (isMounted(value) && input.kind === "picture") {
        out[input.name] = yield* picture({ picture: value.picture, read: input.read, edge: input.edge })
      } else {
        return yield* treeError(`${program.name}: ${input.name} has no value of its kind`, here)
      }
    }
    return out
  })

// A run reads numbers: it runs before any picture is drawn.
const runData = (refs: WorldResources, run: Run, here: string) =>
  captureData(refs, run.program, run.data, here, () =>
    Effect.fail(treeError(`${run.program.name}: a compute program or a simulation reads grids of numbers`, here)),
  )

const captureComputed = (
  refs: WorldResources,
  column: Computed,
  here: string,
): Effect.Effect<ComputedColumn, SceneTreeError> =>
  Effect.map(captureRun(refs, column[RunOf], here), (run): ComputedColumn => ({ run, output: column.output }))

/** Copies given as columns, as the world names them: each column a held array's key or a run's output. */
export const captureCopies = Effect.fnUntraced(function* (refs: WorldResources, checked: Checked, here: string) {
  const column = (value: Float32Array | Computed) =>
    isComputed(value) ? captureComputed(refs, value, here) : Effect.succeed(refs.column(value))
  const { positions, rotations, scales, tints } = checked.columns
  const copies: Copies = {
    count: checked.count,
    positions: yield* column(positions),
    ...(rotations === undefined ? {} : { rotations: yield* column(rotations) }),
    ...(scales === undefined ? {} : { scales: yield* column(scales) }),
    scaleSize: checked.scaleSize,
    ...(tints === undefined ? {} : { tints: yield* column(tints) }),
    low: checked.low,
    high: checked.high,
    scale: checked.scale,
    turned: checked.turned,
  }
  return copies
})

// A cloud's buffer is a resource inside its shape. The world keeps its key.
const isPointCloud = Schema.is(Schema.instanceOf(PointCloud))
const isPackedCloud = Schema.is(Schema.instanceOf(PackedCloud))
const captureGeometry = (refs: WorldResources, geometry: unknown, here: string) => {
  if (isLevelSet(geometry)) {
    return Effect.gen(function* () {
      const { field, level, inside } = geometry
      const { cells, at, low, high } = field
      const fail = (issue: string) => treeError("Space.isosurface: " + issue, here)
      if (field.issue !== undefined) return yield* fail(field.issue)
      if (field.dimensions !== 3 || field.size !== 1 || cells.some((n) => n < 2)) {
        return yield* fail("Give a scalar 3D grid with at least two samples on each axis")
      }
      if (!Number.isFinite(Math.fround(level))) return yield* fail("Give a finite level representable as f32")
      const values = gridSamples(field)
      const data = isComputed(values) ? yield* captureComputed(refs, values, here) : refs.column(values)
      return { kind: "isosurface", data, cells, at, low, high, level, inside }
    })
  }
  if (
    Predicate.hasProperty(geometry, "kind") &&
    geometry.kind === "points" &&
    Predicate.hasProperty(geometry, "data")
  ) {
    const { data } = geometry
    if (isPointCloud(data)) {
      refs.clouds.set(data.name, data.buffer)
      return Effect.succeed({ ...geometry, data: data.name })
    }
    if (isPackedCloud(data)) {
      return Effect.gen(function* () {
        const columns: Record<string, string | ComputedColumn> = {}
        const lanes: ReadonlyArray<readonly [string, Float32Array | Computed | undefined]> = Object.entries(
          data.columns,
        )
        for (const [lane, column] of lanes) {
          if (column === undefined) continue
          columns[lane] = isComputed(column) ? yield* captureComputed(refs, column, here) : refs.column(column)
        }
        return { ...geometry, data: columns }
      })
    }
  }
  if (isResource(geometry) && geometry.data.kind === "mesh" && "positions" in geometry.data.value) {
    const mesh = geometry.data.value
    const parts: ReadonlyArray<Surface & DensityPlacement> | undefined = mesh.surfaces
    if (parts?.some((part) => part.density !== undefined)) {
      return Effect.gen(function* () {
        const surfaces = yield* Effect.forEach(
          parts,
          Effect.fnUntraced(function* (part) {
            const { density, ...rest } = part
            if (density === undefined) return part
            return { ...rest, volumeGrid: yield* volumeGrid(refs, density, here) }
          }),
        )
        return yield* refs.ref(new Resource({ kind: "mesh", value: { ...mesh, surfaces } }), "mesh", here)
      })
    }
  }
  return refs.ref(geometry, "mesh", here)
}

// Resolve the final material and any named surface overrides in the same resource scope.
// An omitted color leaves the mesh's own vertex paint intact.
export const meshWithMaterials = Effect.fnUntraced(function* (
  refs: WorldResources,
  props: ElementNode["props"],
  geometry: unknown,
  here: string,
  vertices?: VertexMap,
) {
  const paint = yield* painted(refs, props["material"], here, vertices)
  if (props["field"] !== undefined) yield* refs.ref(props["field"], "field", here)
  const values = props["materials"]
  const named: Array<readonly [string, object]> = []
  if (Predicate.isObject(values)) {
    for (const [key, v] of Object.entries(values)) {
      named.push([key, yield* painted(refs, v, here, vertices)])
    }
  }
  return {
    ...props,
    ...(Predicate.isObject(values) ? { materials: Object.fromEntries(named) } : {}),
    ...(props["material"] === undefined ? {} : { material: paint }),
    mesh: yield* captureGeometry(refs, geometry, here),
    ...("color" in paint ? { color: paint.color } : {}),
    ...("texture" in paint ? { texture: paint.texture } : {}),
    ...("normalMap" in paint ? { normalMap: paint.normalMap } : {}),
  }
})
