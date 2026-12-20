import * as M from "./math.ts"
import * as Groups from "./groups.ts"
import * as V from "@corte/runtime/Vector"
import * as Result from "effect/Result"
import { mat4 } from "gl-matrix"
import { type Camera, type Mesh, type Pose, type Vec3, InvalidPartError } from "@corte/core/Space"
import type { Placement, World } from "../world.ts"
import type { Clips, Models, Lamp } from "@corte/core/internal/space-engine"
import type { Controls } from "./animation.ts"
import { type CheckedPose, localPlacement, type Posed, pose } from "./pose.ts"

const missing = (mesh: Mesh, at: string, field: "camera" | "lights", named: string) => {
  const kind = field === "camera" ? "camera" : "light"
  const names = mesh.scene?.nodes.filter((n) => n[kind]).map((n) => n.name)
  return new InvalidPartError({
    at,
    field,
    named,
    issue: `No ${kind} on node "${named}". Available ${kind} nodes: ${names?.join(", ") || "none"}`,
  })
}

const axes = (mesh: Mesh, node: Posed, parent: M.Affine) => {
  const position = M.point(M.compose(parent, localPlacement(mesh, node.matrix)), [0, 0, 0])
  const local = node.orientation ? mat4.fromQuat(mat4.create(), node.orientation) : node.matrix
  const matrix = M.compose(parent, localPlacement(mesh, local))
  const direction = V.unit([-(matrix[2] ?? 0), -(matrix[6] ?? 0), -(matrix[10] ?? 0)])
  const up = V.unit([matrix[1] ?? 0, matrix[5] ?? 0, matrix[9] ?? 0])
  return { position, direction, up }
}

const cameraOf = (
  mesh: Mesh,
  name: string,
  controls: Controls,
  placements: ReadonlyArray<Placement>,
  at: string,
  clips?: Clips,
): Result.Result<Camera, InvalidPartError> =>
  Result.gen(function* () {
    const nodes = mesh.scene?.nodes ?? []
    const index = nodes.findIndex((n) => n.name === name)
    const lens = nodes[index]?.camera
    if (!lens) return yield* Result.fail(missing(mesh, at, "camera", name))
    const sample = yield* pose(mesh, controls, at, clips)
    const current = sample.nodes[index]
    if (!current) return yield* Result.fail(missing(mesh, at, "camera", name))
    const parent = placements.reduce<M.Affine>(M.placeIn, M.identity)
    const { position, direction, up } = axes(mesh, current, parent)
    if (Math.hypot(...V.cross(direction, up)) < 1e-9) {
      return yield* Result.fail(
        new InvalidPartError({
          at,
          field: "camera",
          named: name,
          issue: `The placement collapses camera "${name}". Give the camera a nonzero scale.`,
        }),
      )
    }
    const target: Vec3 = [position[0] + direction[0], position[1] + direction[1], position[2] + direction[2]]
    const scale = mesh.scene?.fit?.[0] ?? 1
    const projection = {
      ...lens,
      ...(lens.kind === "orthographic" ? { height: lens.height * scale } : {}),
      ...(lens.near === undefined ? {} : { near: lens.near * scale }),
      ...(lens.far === undefined ? {} : { far: lens.far * scale }),
    }
    return { position, target, up, projection }
  })

export const nodeCamera = <const P extends Pose>(
  mesh: Mesh,
  name: string,
  controls?: CheckedPose<P>,
  placements: ReadonlyArray<Placement> = [],
): Result.Result<Camera, InvalidPartError> => cameraOf(mesh, name, controls ?? {}, placements, "model.camera")

const unknownModel = (at: string, named: string) =>
  new InvalidPartError({ at, named, field: "mesh", issue: `No model is named "${named}"` })

export const cameraFor = (selected: World["camera"], models: Models, prefix: string, clips?: Clips) => {
  if (selected.projection !== undefined) return Result.succeed(selected)
  const mesh = models(selected.mesh)
  const at = prefix + "camera"
  return mesh
    ? cameraOf(mesh, selected.node, selected, selected.placements, at, clips)
    : Result.fail(unknownModel(at, selected.mesh))
}

// Keep the placement chain compact through capture. Solve once per selection,
// then visit its visible instances with the same modulation as authored lamps.
export const lampsFor = (world: World<string, string>, models: Models, prefix: string, clips?: Clips) =>
  Result.gen(function* () {
    const lamps: Array<Lamp> = []
    for (const [i, selection] of (world.importedLights ?? []).entries()) {
      const at = prefix + `importedLights[${i}]`
      const copies = selection.groups.reduce((n, group) => n * Groups.visibleCopies(group), 1)
      if (copies === 0) continue
      const mesh = models(selection.mesh)
      if (!mesh) return yield* Result.fail(unknownModel(at, selection.mesh))
      const nodes = mesh.scene?.nodes ?? []
      const wanted = selection.names && new Set(selection.names)
      for (const name of wanted ?? []) {
        if (!nodes.some((n) => n.name === name && n.light)) return yield* Result.fail(missing(mesh, at, "lights", name))
      }
      const posed = yield* pose(mesh, selection, at, clips)
      const chosen = nodes.flatMap(({ name, light }, index) => {
        const node = posed.nodes[index]
        return light && node?.visible && (!wanted || wanted.has(name)) ? [{ name, light, node }] : []
      })
      if (!chosen.length) continue
      if (copies * chosen.length + lamps.length + (world.lights?.length ?? 0) > (128 * 1024 * 1024) / 64) {
        return yield* Result.fail(
          new InvalidPartError({
            at,
            named: selection.mesh,
            field: "lights",
            issue: "The lights exceed the GPU buffer. Reduce the number of lamp placements.",
          }),
        )
      }
      const scale = mesh.scene?.fit?.[0] ?? 1
      let collapsed: string | undefined
      Groups.eachLamp(selection.groups, (matrix, paint) => {
        for (const { name, node, light } of chosen) {
          const { position, direction } = axes(mesh, node, matrix)
          if (light.kind !== "point" && V.dot(direction, direction) === 0) collapsed = name
          // Fitting changes the units of the file. Keep irradiance at corresponding points.
          const intensity = light.intensity * paint.opacity * (light.kind === "directional" ? 1 : scale * scale)
          lamps.push({
            ...light,
            at,
            name,
            position,
            direction,
            intensity,
            color: Groups.tinted(light.color, paint.tint),
            ...("range" in light ? { range: light.range * scale } : {}),
          })
        }
      })
      if (collapsed !== undefined) {
        return yield* Result.fail(
          new InvalidPartError({
            at,
            field: "lights",
            named: collapsed,
            issue: `The placement collapses light "${collapsed}". Give it a nonzero scale.`,
          }),
        )
      }
    }
    return lamps
  })
