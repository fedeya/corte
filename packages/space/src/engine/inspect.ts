import { build } from "@corte/geometry/internal/build"
import { checkColumns, describeShader } from "./attributes.ts"
import { drawnPixelated } from "./resources.ts"
import { deform, restOf } from "./deform.ts"
import {
  usesPlanar,
  surfacePlacement,
  densityOf,
  bindingOf,
  runsOf,
  materialOver,
  finishOf,
  plainScattering,
} from "./surfaces.ts"
import * as Layers from "./layers.ts"
import { LayerMaps } from "../internal/generated/space-native.ts"
import { planarCall, localLighting, mirrorSettings, reflectionSource } from "./mirror.ts"
import * as M from "./math.ts"
import * as Shadows from "./shadows.ts"
import * as V from "@corte/runtime/Vector"
import * as Groups from "./groups.ts"
import * as Clouds from "./points.ts"
import * as Computes from "./computes.ts"
import * as Schema from "effect/Schema"
import * as Result from "effect/Result"
import * as Space from "@corte/core/Space"
import type { Copies, Group, RectAreaLight, Thing, World, Reflections } from "../world.ts"
import * as Area from "./area.ts"
import {
  type Registered,
  type AnimationSummary,
  type Count,
  type DrawingSummary,
  type InspectWorld,
  type Lamp,
  type MorphSummary,
  type DetailSummary,
  type PassSummary,
  type RectangleLight,
  type AnchorSummary,
  type ShaderSummary,
  type ShapeSummary,
  type SpatialContents,
  variantCounts,
  byVariant,
} from "@corte/core/internal/space-engine"
import { cameraFor, lampsFor } from "./scene-objects.ts"
import { localPlacement, pose, type Posed } from "./pose.ts"
import * as Pass from "./pass.ts"
import type { Piece } from "../internal/solids.ts"
import * as Detail from "./detail.ts"

const isInvalidPart = Schema.is(Space.InvalidPartError)

type Anchored = Parameters<typeof M.placeIn>[1]
// How far a joint went, what was asked when a stop held it short, and the stop it rests on.
const stopped = (value: number, asked: number, { min, max }: { readonly min: number; readonly max: number }) => ({
  ...(value === asked ? {} : { asked }),
  ...(value === min ? { stop: "min" as const } : value === max ? { stop: "max" as const } : {}),
})
// Where a part placed by an anchor or a joint sits, by the rule the renderer places it with.
const anchorOf = (at: string, copies: number, placed: Anchored, matrix: M.Affine): AnchorSummary => {
  const { slide, hinge } = placed
  const travel = slide && M.travelOf(slide)
  const angle = hinge && M.angleOf(hinge)
  return {
    at,
    copies,
    anchor: M.point(matrix, placed.anchor ?? [0, 0, 0]),
    ...(slide === undefined || travel === undefined
      ? {}
      : { slide: { travel, ...stopped(travel, slide.travel, slide) } }),
    ...(hinge === undefined || angle === undefined ? {} : { hinge: { angle, ...stopped(angle, hinge.angle, hinge) } }),
  }
}
const isAnchored = (placed: Anchored) =>
  placed.anchor !== undefined || placed.slide !== undefined || placed.hinge !== undefined
/** The first copy a path draws, as the renderer visits them. */
const firstOf = (path: Pass.Path): M.Affine | undefined => {
  let first: M.Affine | undefined
  path((matrix) => {
    first ??= matrix
  })
  return first
}

type Optics = NonNullable<ReturnType<InspectWorld>["optics"]>[number]
type Layered = NonNullable<ReturnType<InspectWorld>["layers"]>[number]
type Unread = NonNullable<ReturnType<InspectWorld>["unread"]>[number]
const optical = (m: Space.Material | undefined) =>
  m?.transmission !== undefined ||
  m?.ior !== undefined ||
  m?.thickness !== undefined ||
  m?.opacity !== undefined ||
  m?.dispersion !== undefined ||
  m?.volume !== undefined
const mapNames = [
  [LayerMaps.anisotropy | LayerMaps.anisotropyStrength, "anisotropyMap"],
  [LayerMaps.iridescence, "iridescenceMap"],
  [LayerMaps.iridescenceThickness, "iridescenceThicknessMap"],
  [LayerMaps.sheenColor, "sheenColorMap"],
  [LayerMaps.sheenRoughness, "sheenRoughnessMap"],
  [LayerMaps.transmission, "transmissionMap"],
  [LayerMaps.thickness, "thicknessMap"],
] as const
/** A color of linear light as `#RRGGBB`. */
const hex = (linear: Space.Vec3) =>
  "#" +
  linear
    .map((channel) => {
      const c = Math.min(1, Math.max(0, channel))
      const encoded = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
      return Math.round(encoded * 255)
        .toString(16)
        .padStart(2, "0")
    })
    .join("")
    .toUpperCase()

/** A volume with its defaults, and what the renderer makes of each of its parts that isn't off. */
const volumeOf = (
  volume: NonNullable<Space.Material["volume"]>,
  density: ReturnType<typeof densityOf>,
): NonNullable<Optics["volume"]> => {
  const { absorption, scattering } = volume
  const coefficients = Layers.coefficientsOf(volume)
  return {
    ...(density && {
      density: {
        ...density.coordinates,
        toObject: density.toObject.map((n) => (n === 0 ? 0 : n)),
        source: typeof density.grid.values === "string" ? "array" : Computes.labelOf(density.grid.values),
        cells: density.grid.cells,
        low: density.grid.low,
        high: density.grid.high,
      },
    }),
    ...(absorption === undefined
      ? {}
      : { absorption: absorption && { ...absorption, coefficients: coefficients.absorption } }),
    ...(scattering === undefined
      ? {}
      : { scattering: scattering && { ...plainScattering, ...scattering, coefficients: coefficients.scattering } }),
  }
}

// Keep the same run and posed-owner boundaries as the renderer. A named
// shader binds once, but different runs can inherit different materials.
const inspectSurfaces = (
  thing: Thing,
  mesh: Space.Mesh | undefined,
  nodes: ReadonlyArray<Posed> | undefined,
  at: string,
  copies: number,
  computed: ReturnType<typeof Computes.summaries>,
  optics: Array<Optics>,
  layers: Array<Layered>,
  unread: Array<Unread>,
  shadows: {
    readonly blended: ReadonlySet<string>
    readonly low: number
    readonly high: number
    readonly surfaces: Array<NonNullable<SpatialContents["shadowSurfaces"]>[number]>
  },
  inherited?: Reflections,
) => {
  const edits = Object.values(thing.materials ?? {})
  const named = edits.some(
    (paint) =>
      paint.shader !== undefined ||
      paint.layer !== undefined ||
      paint.reflections !== undefined ||
      paint.ambient !== undefined,
  )
  const runs = mesh ? runsOf(mesh) : undefined
  if (runs && Result.isFailure(runs)) return new Map<string | undefined, boolean>()
  const surfaces = new Map<string | undefined, boolean>()
  for (const run of runs?.success ?? [undefined]) {
    const part = run?.part === undefined ? undefined : mesh?.scene?.parts[run.part]
    const node = part === undefined ? undefined : nodes?.[part.node]
    if (node?.visible === false) continue
    const key = named ? run?.name : undefined
    const { call, override } = bindingOf(thing, run?.name, inherited, at)
    const outer = materialOver(override, thing.material)
    const m = materialOver(outer, run?.material)
    const finish = finishOf(
      outer,
      m,
      { roughness: run?.roughnessMap !== undefined, metalness: run?.metalnessMap !== undefined },
      !!call,
    )
    if (shadows.high > 0) {
      const participation = Shadows.participation(thing, {
        unlit: !!m?.unlit,
        blends: !!call && shadows.blended.has(call.name),
        transmission: finish.transmission,
      })
      const opacity = m?.opacity ?? 1
      const low = participation.casting(opacity * shadows.low)
      const high = participation.casting(opacity * shadows.high)
      shadows.surfaces.push({
        at: run?.name === undefined ? at : at + ".materials." + run.name,
        cast: low.cast === high.cast ? low.cast : "material",
        receive: participation.receive,
      })
    }
    surfaces.set(key, surfaces.get(key) === true || !m?.unlit)
    const which = run?.name === undefined ? {} : { surface: run.name }
    if (run?.unread !== undefined && run.unread.length > 0) unread.push({ at, ...which, notes: run.unread })
    const reads = Layers.readsOf(run === undefined ? 0 : Layers.mapsOf(run), outer)
    const resolved = Layers.resolve(m, run ?? {}, reads)
    const because: "unlit" | "matte" | undefined = m?.unlit === true ? "unlit" : m?.matte === true ? "matte" : undefined
    const ignored =
      because === undefined
        ? []
        : (["anisotropy", "iridescence", "sheen"] as const).flatMap((layer) =>
            m?.[layer] === undefined || (layer === "sheen" && because === "matte") ? [] : [{ layer, because }],
          )
    if (Layers.layered(resolved) || ignored.length > 0) {
      const { anisotropy, iridescence, sheen } = resolved
      const maps = mapNames.flatMap(([bit, name]) => ((reads & bit) === 0 ? [] : [name]))
      const [thinnest, thickest] = iridescence.thickness
      const sheenStrength = m?.unlit === true ? 0 : (m?.sheen?.strength ?? 1)
      layers.push({
        at,
        ...which,
        copies,
        ...(anisotropy.strength > 0
          ? {
              anisotropy: {
                ...anisotropy,
                along:
                  mesh !== undefined && mesh.uvs === undefined
                    ? "none"
                    : (reads & LayerMaps.anisotropy) !== 0
                      ? "map"
                      : "tangent",
              },
            }
          : {}),
        ...(iridescence.strength > 0
          ? {
              iridescence: {
                strength: iridescence.strength,
                ior: iridescence.ior,
                thickness: thinnest === thickest ? thickest : [thinnest, thickest],
              },
            }
          : {}),
        ...(sheen.color.some((channel) => channel > 0)
          ? {
              sheen: {
                color: m?.sheen?.color ?? hex(run?.sheenColor ?? [1, 1, 1]),
                strength: sheenStrength,
                roughness: sheen.roughness,
              },
            }
          : {}),
        ...(maps.length === 0 ? {} : { maps }),
        ...(ignored.length === 0 ? {} : { ignored }),
      })
    }
    if (!m || !optical(m)) continue
    const { transmission: amount, metallicMap, metalness, ior, thickness, roughness } = finish
    const varies: ReadonlyArray<"transmissionMap" | "metalnessMap" | "shader"> =
      amount > 0
        ? [
            ...((reads & LayerMaps.transmission) !== 0 ? (["transmissionMap"] as const) : []),
            ...(metallicMap ? (["metalnessMap"] as const) : []),
            ...(call ? (["shader"] as const) : []),
          ]
        : []
    const density = densityOf(override, thing.material, run, surfacePlacement(mesh, run, node))
    if (density && typeof density.grid.values !== "string") computed.add(density.grid.values)
    optics.push({
      at,
      copies,
      ...(run?.name === undefined ? {} : { surface: run.name }),
      opacity: m.opacity ?? 1,
      transmission: m.transmission ?? (m.volume === undefined ? 0 : 1),
      effectiveTransmission: varies.length > 0 ? "per pixel" : amount * (1 - metalness),
      ...(varies.length === 0 ? {} : { transmissionVariesBy: varies }),
      ior,
      thickness,
      dispersion: resolved.dispersion,
      effectiveDispersion: amount > 0 && (thickness > 0 || m.volume !== undefined) ? resolved.dispersion : 0,
      ...(m.volume === undefined ? {} : { volume: volumeOf(m.volume, density), effectiveVolume: amount > 0 }),
      roughness,
      metalness,
      matte: m.matte ?? false,
      unlit: m.unlit ?? false,
    })
  }
  return surfaces
}

// The added width is the image-plane velocity at the depth of the sprite,
// before lens scaling. Match the derivative used by face_camera in scene.wgsl.
const projected = (view: M.View, position: Space.Vec3, travel: Space.Vec3) => {
  const ray = V.subtract(position, view.eye)
  const depth = V.dot(ray, view.forward)
  const rate = view.perspective && Math.abs(depth) > 1e-6 ? V.dot(travel, view.forward) / depth : 0
  const length = Math.hypot(
    V.dot(travel, view.right) - rate * V.dot(ray, view.right),
    V.dot(travel, view.up) - rate * V.dot(ray, view.up),
  )
  return length > 1e-6 ? length : 0
}

/**
 * How the parts among copies placed on the GPU from columns are measured: along `path`, through
 * each copy when the film holds the columns' arrays (`exact`), or through the corners of the
 * copies' bounds otherwise, where `scaled` says a copy's scale may come near 0.
 */
interface Counting {
  readonly path: Pass.Path
  readonly exact: boolean
  readonly scaled: boolean
}

/** Copies placed from columns, as rows: each copy's own when the film holds every column's array, or the corners of their bounds. */
const copyRows = (copies: Copies, buffers: Clouds.Buffers | undefined) => {
  const held = (column: Copies["positions"] | undefined) =>
    column === undefined ? undefined : typeof column === "string" ? buffers?.get(column)?.data : null
  const [positions, rotations, scales] = [held(copies.positions), held(copies.rotations), held(copies.scales)]
  const triple = (values: ArrayLike<number>, i: number): V.Vec => [
    values[i * 3] ?? 0,
    values[i * 3 + 1] ?? 0,
    values[i * 3 + 2] ?? 0,
  ]
  if (positions && rotations !== null && scales !== null) {
    return {
      exact: true,
      scaled: false,
      rows: Array.from({ length: copies.count }, (_, i) => ({
        position: triple(positions, i),
        ...(rotations === undefined ? {} : { rotation: triple(rotations, i) }),
        ...(scales === undefined ? {} : { scale: copies.scaleSize === 1 ? (scales[i] ?? 1) : triple(scales, i) }),
      })),
    }
  }
  const { low, high, scale } = copies
  return {
    exact: false,
    scaled: copies.scales !== undefined,
    rows: [0, 1, 2, 3, 4, 5, 6, 7].map((bits) => ({
      position: [bits & 1 ? high[0] : low[0], bits & 2 ? high[1] : low[1], bits & 4 ? high[2] : low[2]] as V.Vec,
      scale,
    })),
  }
}

/** Each copy of `group`, placed by its row, under `parent`. */
const throughCopies =
  (parent: Pass.Path, group: Group, rows: ReadonlyArray<M.Placed>): Pass.Path =>
  (visit, view) =>
    parent((matrix, paint) => {
      const base = M.placeIn(matrix, group)
      for (const row of rows) visit(M.placeIn(base, row), paint)
    }, view)

export const inspectWorld =
  (
    world: World<string, string>,
    pieces: WeakMap<Thing, Piece>,
    buffers: Clouds.Buffers,
    blended: ReadonlySet<string>,
    fields: ReadonlyArray<Registered>,
  ): InspectWorld =>
  (inputs, models, shape) => {
    // The picture's width over its height, square when the layout can't say.
    const aspect = shape !== undefined && Number.isFinite(shape) && shape > 0 ? shape : 1
    const batches: Array<Count & { at: string }> = []
    const reflections: Array<NonNullable<SpatialContents["reflections"]>[number]> = []
    const ambient: Array<NonNullable<SpatialContents["ambient"]>[number]> = []
    const shapes: Array<ShapeSummary> = []
    const computed = Computes.summaries()
    const readsComputed = (call: Pass.Call) => {
      for (const column of call.attributes ?? []) if ("computed" in column) computed.add(column.computed)
    }
    const shown = new Map<string, { readonly as: DrawingSummary["as"]; readonly on: Array<string> }>()
    const show = (name: string, role: DrawingSummary["as"], at: string) => {
      const known = shown.get(name)
      if (known === undefined) shown.set(name, { as: role, on: [at] })
      else if (!known.on.includes(at)) known.on.push(at)
    }
    const paints = (
      paint: { readonly texture?: string; readonly normalMap?: string },
      at: string,
      shader?: Pass.Call | null,
    ) => {
      for (const role of ["texture", "normalMap"] as const) {
        const name = paint[role]
        if (name !== undefined) show(name, role, at)
      }
      if (shader) {
        for (const [key, given] of Object.entries(shader.data ?? {})) {
          if (given.kind === "picture") {
            show(given.picture, given.read === "data" ? "data" : "texture", at + ".shader." + key)
          }
        }
      }
    }
    const animations: Array<AnimationSummary> = []
    const optics: Array<Optics> = []
    const layers: Array<Layered> = []
    const unread: Array<Unread> = []
    const shadowSurfaces: Array<NonNullable<SpatialContents["shadowSurfaces"]>[number]> = []
    const shaders: Array<ShaderSummary> = []
    let nextReader = 0
    const graph = new Pass.Graph()
    const morphs: Array<MorphSummary> = []
    const anchors: Array<AnchorSummary> = []
    const poseIssues: Array<Space.InvalidPartError> = []
    let importedCamera: (Space.Camera & { readonly name: string }) | undefined
    let importedLights: ReadonlyArray<Lamp> | undefined
    if (models && world.camera.mesh !== undefined) {
      const camera = cameraFor(world.camera, models, "")
      if (Result.isFailure(camera)) poseIssues.push(camera.failure)
      else importedCamera = { name: world.camera.node, ...camera.success }
    }
    if (models && world.importedLights?.length) {
      const lights = lampsFor(world, models, "")
      if (Result.isFailure(lights)) poseIssues.push(lights.failure)
      else importedLights = lights.success
    }
    const views: Array<{
      view: M.View
      pass?: string
      excluded: ReadonlyArray<string>
      omitted?: ReadonlySet<number>
    }> = []
    const main = world.camera.mesh === undefined ? world.camera : importedCamera
    if (main) views.push({ view: M.viewOf(main, aspect), excluded: [] })
    const measure: Array<() => void> = []
    // What a group's things read of the view of the nearest group round them that sees what's
    // round it: its reflections, and its light from all round.
    interface ReflectionUse {
      readonly held: number
      readonly readsParent: boolean
      readonly litByParent: boolean
    }
    const visit = (
      things: World["things"],
      path: string,
      parent: number,
      visible: number,
      placements: Pass.Path,
      instanceCount = 1,
      moving = false,
      inherited?: Reflections,
      local = false,
      around = false,
      // Among copies placed on the GPU from columns, how their parts with levels are measured.
      counting?: Counting,
      varying = false,
    ): ReflectionUse => {
      let held = 0
      let readsParent = false
      let litByParent = false
      things.forEach((thing, index) => {
        const at = `${path}[${index}]`
        const mode = thing.reflections
        const reflects = typeof mode === "object" ? mode.kind : mode
        const lit = localLighting(thing.ambient, around)
        const lighting = localLighting(mode, local)
        const edits = "mesh" in thing ? Object.entries(thing.nodes ?? {}).filter(([, edit]) => isAnchored(edit)) : []
        const rows =
          "mesh" in thing || "levels" in thing
            ? []
            : (thing.placements ?? []).flatMap((row, i) => (isAnchored(row) ? [i] : []))
        const first = isAnchored(thing) || edits.length > 0 || rows.length > 0 ? firstOf(placements) : undefined
        const world = first && M.placeIn(first, thing)
        if (world && isAnchored(thing)) anchors.push(anchorOf(at, parent, thing, world))
        for (const i of rows) {
          const row = "mesh" in thing || "levels" in thing ? undefined : thing.placements?.[i]
          if (world && row) anchors.push(anchorOf(`${at}.placements[${i}]`, parent, row, M.placeIn(world, row)))
        }
        if ("mesh" in thing) {
          if (visible > 0 && reflects === "sky") reflections.push({ at, reflects, copies: visible, things: 1 })
          if (visible > 0 && thing.ambient === "sky") ambient.push({ at, from: "sky", copies: visible, things: 1 })
          paints(thing, at, thing.material?.shader)
          for (const [name, surface] of Object.entries(thing.materials ?? {})) {
            const path = `${at}.materials.${name}`
            paints(surface, path, surface.shader)
            const choice = surface.reflections
            if (visible > 0 && choice === "sky") {
              reflections.push({ at: path, reflects: choice, copies: visible, things: 1 })
            }
            if (visible > 0 && surface.ambient === "sky") {
              ambient.push({ at: path, from: "sky", copies: visible, things: 1 })
            }
          }
          const shape = thing.mesh
          let mesh = typeof shape === "string" && parent > 0 ? models?.(shape) : undefined
          if (
            typeof shape !== "string" &&
            shape.kind !== "text" &&
            ("wall" in shape || (shape.kind === "plane" && thing.deformation && usesPlanar(thing))) &&
            parent > 0
          ) {
            try {
              mesh = build(shape)
            } catch (error) {
              throw new Space.InvalidPartError({ at, field: "mesh", named: shape.kind, issue: String(error) })
            }
          }
          const piece = typeof shape === "string" && parent > 0 ? pieces.get(thing) : undefined
          if (piece !== undefined) shapes.push({ at, copies: parent, kind: "piece", ...piece })
          let nodes: ReadonlyArray<Posed> | undefined
          // Static rigid nodes also place density, even with no animation or edits.
          const gridOnModel =
            mesh?.scene &&
            (thing.material?.volumeGrid || Object.values(thing.materials ?? {}).some((p) => p.volumeGrid))
          if (mesh && (thing.nodes || thing.animation || gridOnModel || mesh.scene?.nodes.some((n) => n.morphs))) {
            const posed = pose(mesh, thing, at)
            if (Result.isFailure(posed)) {
              poseIssues.push(posed.failure)
              return
            }
            nodes = posed.success.nodes
            for (const [name, edit] of edits) {
              const node = posed.success.nodes[mesh.scene?.nodes.findIndex((n) => n.name === name) ?? -1]
              if (world && node) {
                const placed = M.compose(world, localPlacement(mesh, node.matrix))
                anchors.push(anchorOf(`${at}.nodes.${name}`, parent, edit, placed))
              }
            }
            for (const clip of posed.success.animations) animations.push({ at, copies: parent, ...clip })
            for (const [i, part] of (mesh.scene?.nodes ?? []).entries()) {
              const current = posed.success.nodes[i]
              if (part.morphs && current) {
                morphs.push({
                  at,
                  copies: parent,
                  name: part.name,
                  visible: current.visible,
                  targets: part.morphs.map(({ name, weight }, j) => ({ name, weight: current.weights[j] ?? weight })),
                })
              }
            }
          }
          let reader: number | undefined
          if (visible > 0) {
            const empty = typeof shape !== "string" && shape.kind === "points" && shape.count === 0
            // Casting is monotone in opacity. Only the two extremes can change the
            // answer for a batch. A detail level casts only for the main camera.
            let low = 1
            let high = empty ? 0 : 1
            if (!empty && varying && counting?.exact !== false) {
              high = 0
              ;(counting?.path ?? placements)((_, paint) => {
                low = Math.min(low, paint.opacity)
                high = Math.max(high, paint.opacity)
              }, views[0]?.view)
            }
            const surfaces = inspectSurfaces(
              thing,
              mesh,
              nodes,
              at,
              visible,
              computed,
              optics,
              layers,
              unread,
              { blended, low, high, surfaces: shadowSurfaces },
              inherited,
            )
            if (!empty && surfaces.size !== 0) held++
            let captured = false
            let litHere = false
            for (const [surface, shaded] of surfaces) {
              const here = surface === undefined ? at : at + ".materials." + surface
              const { call: authored, layer, reflection, override } = bindingOf(thing, surface, inherited, here)
              const planar = shaded && usesPlanar(thing)
              const call = planar ? planarCall(authored) : authored
              if (planar && !empty) {
                reflections.push({ at: here, reflects: "planar", copies: visible, things: 1 })
              }
              const source = shaded ? reflectionSource(mode, override?.reflections, lighting) : "sky"
              const lights = shaded ? reflectionSource(thing.ambient, override?.ambient, lit) : "sky"
              if (!empty && source === "group") readsParent = true
              if (!empty && lights === "group") litByParent = true
              if (!empty && source === "mesh" && !captured) {
                reflections.push({ at, reflects: "surroundings", copies: visible, things: 1 })
                captured = true
              }
              if (!empty && lights === "mesh" && !litHere) {
                ambient.push({ at, from: "surroundings", copies: visible, things: 1 })
                litHere = true
              }
              const settings = mirrorSettings(reflection)
              if (settings) reflections.push({ at: here, reflects: "mirror", copies: visible, things: 1, ...settings })
              if (call) {
                if (
                  typeof shape !== "string" &&
                  shape.kind === "isosurface" &&
                  call.attributes?.some((a) => a.step === "vertex")
                ) {
                  throw new Space.InvalidPartError({
                    at,
                    field: "shader",
                    named: call.name,
                    issue: "Space.isosurface changes its vertices. Use position, normal or instance attributes",
                  })
                }
                let vertices = mesh ? mesh.positions.length / 3 : undefined
                // Text tessellation needs the loaded font and runs in the renderer.
                if (
                  !mesh &&
                  typeof shape !== "string" &&
                  shape.kind !== "text" &&
                  shape.kind !== "points" &&
                  shape.kind !== "isosurface" &&
                  call.attributes?.some((a) => a.step === "vertex")
                ) {
                  try {
                    vertices = build(shape).positions.length / 3
                  } catch (error) {
                    throw new Space.InvalidPartError({ at, field: "mesh", named: shape.kind, issue: String(error) })
                  }
                }
                checkColumns(call, at, instanceCount, vertices)
                readsComputed(call)
                if (authored) {
                  shaders.push({
                    ...describeShader(authored),
                    at,
                    copies: visible,
                    ...(layer ? { layer } : {}),
                    ...(surface === undefined ? {} : { surface }),
                  })
                }
                if (call.passes) {
                  const id = ++nextReader
                  if (surface === undefined) reader = id
                  const moved =
                    planar && mesh && thing.deformation
                      ? deform(mesh, restOf(mesh), fields, thing.deformation, undefined, -1, (issue) => {
                          throw new Space.InvalidPartError({
                            at: here,
                            field: "deformation",
                            named: typeof shape === "string" ? shape : shape.kind,
                            issue,
                          })
                        }).positions
                      : undefined
                  Pass.forReader(
                    call,
                    thing,
                    mesh,
                    placements,
                    here,
                    (plane) => {
                      graph.bind(call, id, layer, here, plane)
                      return id
                    },
                    moved,
                    main?.position,
                  )
                }
              }
            }
          }
          if (typeof shape !== "string" && parent > 0) {
            const common = { at, copies: parent, ...("wall" in shape ? { wall: shape.wall } : {}) }
            switch (shape.kind) {
              case "ribbon":
                shapes.push({ ...common, kind: shape.kind, points: shape.points.length })
                break
              case "isosurface": {
                const { data, cells, low, high, level, inside } = shape
                if (typeof data !== "string") computed.add(data)
                shapes.push({
                  ...common,
                  kind: shape.kind,
                  cells,
                  low,
                  high,
                  samples: shape.at,
                  level,
                  inside,
                  source: typeof data === "string" ? "array" : Computes.labelOf(data),
                  bytes: cells[0] * cells[1] * cells[2] * Float32Array.BYTES_PER_ELEMENT,
                })
                break
              }
              case "points":
                shapes.push({
                  ...common,
                  kind: shape.kind,
                  shape: shape.shape,
                  count: shape.count,
                  diameter: [shape.diameter * shape.narrowest, shape.diameter * shape.widest],
                  colored: shape.colored,
                  faded: shape.faded,
                  low: shape.low,
                  high: shape.high,
                  bytes: shape.count * Clouds.pointFloats * Float32Array.BYTES_PER_ELEMENT,
                  ...(typeof shape.data === "string"
                    ? {}
                    : {
                        packed: Object.fromEntries(
                          Object.entries(shape.data).map(([lane, column]) => {
                            if (typeof column === "string") return [lane, "array"]
                            computed.add(column)
                            return [lane, Computes.labelOf(column)]
                          }),
                        ),
                      }),
                })
                break
              case "sprite": {
                const summary = { ...common, kind: shape.kind, shape: shape.shape ?? "rectangle" }
                const index = shapes.push(summary) - 1
                if (moving && visible > 0) {
                  measure.push(() => {
                    const layer = thing.material?.layer
                    const ranges = views.flatMap(({ view, pass, excluded, omitted }) =>
                      (layer && excluded.includes(layer)) || (reader !== undefined && omitted?.has(reader))
                        ? []
                        : [{ view, ...(pass !== undefined ? { pass } : {}), min: Infinity, max: 0, count: 0 }],
                    )
                    placements((matrix, paint) => {
                      if (!paint.travel) return
                      const center = M.point(matrix, M.jointAt(thing))
                      for (const range of ranges) {
                        const length = projected(range.view, center, paint.travel)
                        range.count++
                        range.min = Math.min(range.min, length)
                        range.max = Math.max(range.max, length)
                      }
                    })
                    const travel = ranges.flatMap(({ view: _, ...range }) => (range.count > 0 ? [range] : []))
                    if (travel.length) shapes[index] = { ...summary, travel }
                  })
                }
                break
              }
              case "text":
                shapes.push({ ...common, kind: shape.kind, text: shape.text, font: shape.font })
                break
              default:
                shapes.push({ ...common, kind: shape.kind })
            }
          }
          return
        }
        const sees = mode === "surroundings" || thing.ambient === "surroundings"
        // Batch totals describe the authored repetitions. Only visible copies bind shaders.
        const placed = "things" in thing ? thing.copies : undefined
        const copied = "levels" in thing ? undefined : thing.placements
        const hasTravel = moving || !!copied?.some((row) => row.spriteTravel !== undefined)
        const varies = varying || "levels" in thing || !!copied?.some((row) => Groups.coverage(row) < 1)
        const authored = placed?.count ?? copied?.length
        const copies = parent * (authored ?? 1)
        // Copies placed on the GPU have no place here: what reads a copy's place reads none.
        const under = (variant?: string, level?: number): Pass.Path =>
          placed === undefined ? Pass.under(placements, thing, variant, level) : () => {}
        // Each active variant may hold a different number of visible objects.
        const template = (
          children: World["things"],
          path: string,
          total: number,
          active: number,
          variant?: string,
          level?: number,
        ) => {
          const before = reflections.length
          const beforeAmbient = ambient.length
          const nested = visit(
            children,
            path + ".things",
            total,
            visible * active,
            under(variant, level),
            authored ?? instanceCount,
            hasTravel,
            mode ?? inherited,
            lighting,
            lit,
            placed !== undefined
              ? (() => {
                  const { rows, exact, scaled } = copyRows(placed, buffers)
                  return { path: throughCopies(placements, thing, rows), exact, scaled }
                })()
              : counting && { ...counting, path: Pass.under(counting.path, thing, variant, level) },
            varies,
          )
          held += nested.held * active
          // The nearest group that sees what's round it serves its things' reflections and light
          // alike, whichever of the two it says.
          const opens = sees && (nested.readsParent || nested.litByParent)
          if (!opens && nested.readsParent) readsParent = true
          if (!opens && nested.litByParent) litByParent = true
          const shown = visible * active > 0 && nested.held > 0
          if (shown && (reflects === "sky" || (opens && nested.readsParent))) {
            const kind = reflects === "sky" ? "sky" : "surroundings"
            reflections.splice(before, 0, { at: path, reflects: kind, copies: visible * active, things: nested.held })
          }
          if (shown && (thing.ambient === "sky" || (opens && nested.litByParent))) {
            const from = thing.ambient === "sky" ? "sky" : "surroundings"
            ambient.splice(beforeAmbient, 0, { at: path, from, copies: visible * active, things: nested.held })
          }
        }
        if ("levels" in thing) {
          // Each level as what a view may draw; which each view drew is counted once the passes are known.
          thing.levels.forEach((level, i) => template(level.things, `${at}.levels[${i}]`, copies, 1, undefined, i))
          details.push({
            at,
            copies,
            levels: thing.levels,
            path: Pass.under(counting?.path ?? placements, thing),
            exact: counting?.exact ?? true,
            scaled: counting?.scaled ?? false,
          })
        } else if ("things" in thing) {
          if (placed !== undefined) {
            const from = (column: string | Parameters<typeof Computes.labelOf>[0]) => {
              if (typeof column === "string") return "array"
              computed.add(column)
              return Computes.labelOf(column)
            }
            batches.push({
              at,
              copies,
              placed: {
                position: from(placed.positions),
                ...(placed.rotations === undefined ? {} : { rotation: from(placed.rotations) }),
                ...(placed.scales === undefined ? {} : { scale: from(placed.scales) }),
                ...(placed.tints === undefined ? {} : { tint: from(placed.tints) }),
                low: placed.low,
                high: placed.high,
              },
            })
          } else if (thing.placements !== undefined) batches.push({ at, copies })
          template(thing.things, at, copies, Groups.visibleCopies(thing))
        } else {
          const counts = variantCounts(thing.placements, parent)
          const active = Groups.visibleVariants(thing.placements)
          batches.push({ at, copies, ...byVariant(counts) })
          thing.variants.forEach(({ name, things }, i) =>
            template(things, `${at}.variants[${i}]`, counts.get(name) ?? 0, active.get(name) ?? 0, name),
          )
        }
      })
      return { held, readsParent, litByParent }
    }
    const passes: Array<PassSummary> = []
    const details: Array<{
      readonly at: string
      readonly copies: number
      readonly levels: ReadonlyArray<Detail.Level>
      readonly path: Pass.Path
      readonly exact: boolean
      readonly scaled: boolean
    }> = []
    try {
      visit(world.things, "things", 1, 1, Pass.root)
      world.post?.forEach((call, i) => {
        const at = "post[" + i + "]"
        shaders.push({ ...describeShader(call), at, copies: 1 })
        readsComputed(call)
        paints({}, at, call)
        graph.bind(call, ++nextReader, undefined, at, "post")
      })
      if (graph.nodes.size > 0) {
        const planned = graph.order()
        if (Result.isFailure(planned)) poseIssues.push(planned.failure)
        else {
          for (const node of planned.success) {
            const { pass, readers, outputs } = node
            const camera = cameraFor(
              pass.camera ?? world.camera,
              models ?? (() => undefined),
              "passes." + pass.name + ".",
            )
            if (Result.isFailure(camera)) {
              poseIssues.push(camera.failure)
              continue
            }
            const view = Pass.viewpoint(pass, camera.success, aspect, node.displacement)
            views.push({ view, pass: pass.name, excluded: pass.exclude, omitted: new Set(graph.omitted(node)) })
            const { mirrored, eye, forward } = view
            passes.push({
              name: pass.name,
              outputs: Array.from(outputs.keys()),
              readers: readers.map((r) => r.at),
              excluded: pass.exclude,
              mirrored,
              eye,
              forward,
            })
          }
        }
      }
      for (const run of measure) run()
    } catch (error) {
      if (!isInvalidPart(error)) throw error
      poseIssues.push(error)
    }
    // What each view drew of each part with levels, chosen as the renderer chooses.
    const chosen: Array<DetailSummary> = []
    try {
      for (const { at, copies, levels, path, exact, scaled } of details) {
        const summary = {
          at,
          copies,
          levels: levels.map(({ pictureHeight }) => (pictureHeight === undefined ? {} : { pictureHeight })),
        }
        // How tall each view's picture is where each copy, or each corner of their bounds, stands.
        const measured = views.map(({ pass, view }) => {
          const heights: Array<number> = []
          // Which side of the camera each corner of the bounds stands: depth is even along the
          // bounds, so where the corners lie both sides, some copy may stand at the camera itself.
          const sides = new Set<number>()
          path((matrix) => {
            heights.push(Detail.pictureHeight(matrix, view))
            sides.add(Math.sign(V.dot(V.subtract(M.point(matrix, [0, 0, 0]), view.eye), view.forward)))
          }, view)
          const finite = heights.filter(Number.isFinite)
          const straddles = !exact && view.perspective && sides.has(1) && sides.has(-1)
          return { pass, heights, least: straddles ? 0 : Math.min(...finite), most: Math.max(...finite) }
        })
        const named = (pass: string | undefined) => (pass === undefined ? {} : { pass })
        if (exact) {
          chosen.push({
            ...summary,
            chosen: "counted",
            views: measured.map(({ pass, heights, least, most }) => {
              const drawn = levels.map(() => 0)
              let none = 0
              for (const height of heights) {
                const level = Detail.levelAt(levels, height)
                if (level < 0) none++
                else drawn[level] = (drawn[level] ?? 0) + 1
              }
              return { ...named(pass), drawn, none, ...(least <= most ? { pictureHeight: { least, most } } : {}) }
            }),
          })
          continue
        }
        // Within the bounds: every level whose heights meet the range, up to as tall as can be
        // when a copy's scale may come near 0.
        chosen.push({
          ...summary,
          chosen: "within bounds",
          views: measured.map(({ pass, least, most }) => {
            const top = scaled ? Infinity : most
            const first = Detail.levelAt(levels, least)
            const last = Detail.levelAt(levels, top)
            const reaches = (level: number) => (level < 0 ? levels.length : level)
            const possible =
              first < 0 ? [] : Array.from({ length: reaches(last) - first + (last < 0 ? 0 : 1) }, (_, i) => first + i)
            return {
              ...named(pass),
              possible,
              none: last < 0,
              ...(least <= most ? { pictureHeight: scaled ? { least } : { least, most } } : {}),
            }
          }),
        })
      }
    } catch (error) {
      if (!isInvalidPart(error)) throw error
      poseIssues.push(error)
    }
    // A surface's drawing has a size of its own, never its box's.
    const drawings: Array<DrawingSummary> = (inputs ?? []).flatMap(({ name, width, height }) => {
      const use = shown.get(name)
      if (use === undefined || typeof width !== "number" || typeof height !== "number") return []
      return [{ name, width, height, as: use.as, sampling: drawnPixelated(name) ? "pixelated" : "smooth", on: use.on }]
    })
    // Match the renderer's sun and lamp order, with or without scattering.
    const scatter = world.fog?.scatter
    const light = world.light || undefined
    const sunless = !Shadows.hasSun(world)
    const report = (settings: ReturnType<typeof Shadows.settings>) =>
      settings
        ? {
            shadowed: settings.intensity > 0,
            shadow: {
              ...settings,
              resolution: settings.resolution ?? ("auto" as const),
              softness: settings.softness ?? ("auto" as const),
              normalBias: settings.normalBias ?? ("auto" as const),
            },
          }
        : { shadowed: false }
    // A rectangle light's sides and face, as the renderer lays them out.
    const rectangle = (lamp: RectAreaLight): RectangleLight => {
      const { right, top, shadow } = Area.panelOf(lamp)
      return {
        kind: "rectArea",
        position: lamp.position,
        width: lamp.width,
        height: lamp.height,
        facing: V.unit(V.cross(right, top)),
        up: V.unit(top),
        color: lamp.color,
        intensity: lamp.intensity ?? 1,
        scatter: lamp.scatter ?? 1,
        shadowed: shadow,
      }
    }
    const lights: NonNullable<SpatialContents["lights"]> = [
      ...(sunless
        ? []
        : [{ kind: "sun" as const, scatter: light?.scatter ?? 1, ...report(Shadows.settings(light?.shadow, "sun")) }]),
      ...(world.lights ?? []).map((lamp) =>
        lamp.kind === "rectArea"
          ? rectangle(lamp)
          : {
              kind: lamp.kind,
              position: lamp.position,
              scatter: lamp.scatter ?? 1,
              ...report(Shadows.settings(lamp.shadow, lamp.kind)),
            },
      ),
      ...(importedLights ?? []).map((lamp) => ({
        kind: "imported" as const,
        position: lamp.position,
        scatter: 1,
        shadowed: false,
      })),
    ]
    const scattering: SpatialContents["scattering"] =
      scatter === undefined ? undefined : { strength: scatter.strength ?? 1, forward: scatter.forward ?? 0.2, lights }
    return {
      ...(shadowSurfaces.length ? { shadowSurfaces } : {}),
      ...(lights.length || scattering ? { lights } : {}),
      ...(scattering === undefined ? {} : { scattering }),
      ...(batches.length === 0 ? {} : { spatialBatches: batches }),
      ...(shapes.length === 0 ? {} : { shapes }),
      ...(animations.length === 0 ? {} : { animations }),
      ...(optics.length ? { optics } : {}),
      ...(layers.length ? { layers } : {}),
      ...(unread.length ? { unread } : {}),
      ...(shaders.length ? { shaders } : {}),
      ...(computed.list.length ? { computes: computed.list } : {}),
      ...(passes.length ? { passes } : {}),
      ...(reflections.length ? { reflections } : {}),
      ...(ambient.length ? { ambient } : {}),
      ...(chosen.length === 0 ? {} : { details: chosen }),
      ...(morphs.length === 0 ? {} : { morphs }),
      ...(anchors.length === 0 ? {} : { anchors }),
      ...(importedCamera === undefined ? {} : { importedCamera }),
      ...(importedLights === undefined ? {} : { importedLights }),
      ...(poseIssues.length === 0 ? {} : { poseIssues }),
      ...(drawings.length === 0 ? {} : { drawings }),
    }
  }
