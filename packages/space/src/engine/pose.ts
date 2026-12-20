import * as M from "./math.ts"
import { unit } from "@corte/runtime/Vector"
import { mat4, quat, type ReadonlyMat4 } from "gl-matrix"
import * as Result from "effect/Result"
import { InvalidPartError, type Mesh, type Skin, type Pose, type Vec3 } from "@corte/core/Space"
import type { Clips, SampledClip } from "@corte/core/internal/space-engine"
import type * as Types from "effect/Types"
import { animate, type Controls } from "./animation.ts"

type Edits = NonNullable<Pose["nodes"]>
export type Play = NonNullable<Pose["animation"]>
// keyof alone only sees fields common to every take in a union.
type Keys<U> = U extends unknown ? keyof U : never
type Exact<T, U> = Types.NoExcessProperties<T, Record<Keys<U>, never>>
// Only the builders accept explicit removal. Shared poses contain resolved values.
type Patch = {
  readonly [K in keyof Edits[string]]?: K extends "morphs"
    ? Readonly<Record<string, number | undefined>> | undefined
    : Edits[string][K] | undefined
}
export type NodeEdits = Readonly<Record<string, Patch | undefined>>
type SampleOf<A> = A extends ReadonlyArray<infer S> ? S : NonNullable<A>
type CheckedSample<A> = Exact<SampleOf<Play>, SampleOf<A>>
type CheckedPlay<A> = CheckedSample<A> | ReadonlyArray<CheckedSample<A>>
type LayerOf<E> = E extends { readonly animation?: infer A } ? A : never
type CheckedEdit<T, E> = Exact<T, NonNullable<E>> & { readonly animation?: CheckedPlay<LayerOf<E>> | undefined }
export type AnimationInput<A> = A & (CheckedPlay<A> | undefined)
export type NodeInput<E> = E & { [K in keyof E]: CheckedEdit<Patch, E[K]> | undefined }
type ExactEdits<E> = { [K in keyof E]: CheckedEdit<Edits[string], E[K]> }
export type CheckedPose<P extends Pose> = P &
  Exact<Pose, P> & {
    readonly animation?: CheckedPlay<P["animation"]>
    readonly nodes?: ExactEdits<NonNullable<P["nodes"]>>
  }

export interface Posed {
  readonly weights: ReadonlyArray<number>
  readonly matrix: ReadonlyMat4
  readonly deformationAxes?: ReadonlyMat4
  readonly orientation?: quat
  readonly visible: boolean
}

const unknown = (at: string, named: string, available: ReadonlyArray<string>) =>
  new InvalidPartError({
    at: at + ".nodes",
    field: "nodes",
    named,
    issue: `The model has no node "${named}"; it has ${available.join(", ") || "none"}`,
  })

/** Solve in parent order. Both rigid surfaces and joints read the same transforms. */
export const pose = (
  mesh: Mesh,
  controls: Controls,
  at: string,
  clips?: Clips,
): Result.Result<{ nodes: ReadonlyArray<Posed>; animations: ReadonlyArray<SampledClip> }, InvalidPartError> => {
  const edits = controls.nodes
  const nodes = mesh.scene?.nodes ?? []
  if (edits !== undefined) {
    const names = new Set(nodes.map((node) => node.name))
    for (const key of Object.keys(edits)) if (!names.has(key)) return Result.fail(unknown(at, key, [...names]))
  }
  const playback = animate(mesh, controls, at, clips)
  if (Result.isFailure(playback)) return Result.fail(playback.failure)
  const { moved, animations } = playback.success
  const posed: Array<Posed> = []
  const oriented = nodes.some((node) => node.camera || node.light)
  for (const [index, node] of nodes.entries()) {
    const edit = edits !== undefined && Object.hasOwn(edits, node.name) ? edits[node.name] : undefined
    const current = moved[index]
    const overrides = edit?.morphs
    let weights = current?.weights ?? []
    if (overrides !== undefined) {
      const targets = node.morphs ?? []
      for (const key of Object.keys(overrides)) {
        if (!targets.some((target) => target.name === key)) {
          return Result.fail(
            new InvalidPartError({
              at: at + ".nodes." + node.name + ".morphs",
              field: "morphs",
              named: key,
              issue: `Node "${node.name}" has no morph target "${key}". Available targets: ${targets.map((target) => target.name).join(", ") || "none"}`,
            }),
          )
        }
      }
      weights = targets.map(
        ({ name, weight }, i) => (Object.hasOwn(overrides, name) ? overrides[name] : undefined) ?? weights[i] ?? weight,
      )
    }
    const placed = edit?.position ?? current?.translation
    const [tx = 0, ty = 0, tz = 0] =
      edit?.slide === undefined ? (placed ?? []) : M.jointAt({ position: placed, slide: edit.slide })
    const [x = 0, y = 0, z = 0, w = 1] = current?.rotation ?? []
    const turned =
      edit?.rotation === undefined
        ? quat.fromValues(x, y, z, w)
        : quat.fromEuler(quat.create(), ...edit.rotation, "zyx")
    // A hinge turns the node, as it sits, round a line of its parent's through its anchor.
    const rotation =
      edit?.hinge === undefined
        ? turned
        : quat.multiply(
            quat.create(),
            quat.setAxisAngle(quat.create(), unit(edit.hinge.axis), (M.angleOf(edit.hinge) * Math.PI) / 180),
            turned,
          )
    const scale = edit?.scale ?? current?.scale ?? []
    const [sx = 1, sy = 1, sz = 1] = typeof scale === "number" ? [scale, scale, scale] : scale
    const local = mat4.fromRotationTranslationScale(mat4.create(), rotation, [tx, ty, tz], [sx, sy, sz])
    // An anchor of the node's own lands on its position: turned and sized round it.
    if (edit?.anchor !== undefined) mat4.translate(local, local, [-edit.anchor[0], -edit.anchor[1], -edit.anchor[2]])
    const parent = posed[node.parent]
    // A part can start at scale zero and open later. Keep its true placement
    // for sampling, and carry a full set of axes for the field's displacements.
    let deformationAxes: ReadonlyMat4 | undefined
    if (sx === 0 || sy === 0 || sz === 0 || parent?.deformationAxes !== undefined) {
      const axes = mat4.fromRotationTranslationScale(mat4.create(), rotation, [0, 0, 0], [sx || 1, sy || 1, sz || 1])
      deformationAxes = parent === undefined ? axes : mat4.multiply(axes, parent.deformationAxes ?? parent.matrix, axes)
    }
    posed.push({
      weights,
      // A glTF lens or light inherits turns, independent of the scale used to place its pivot.
      ...(oriented
        ? { orientation: parent?.orientation ? quat.multiply(quat.create(), parent.orientation, rotation) : rotation }
        : {}),
      ...(deformationAxes === undefined ? {} : { deformationAxes }),
      matrix: parent === undefined ? local : mat4.multiply(mat4.create(), parent.matrix, local),
      visible: parent?.visible !== false && edit?.visible !== false,
    })
  }
  return Result.succeed({ nodes: posed, animations })
}

/** Joint matrices in GPU order, after animation and node edits. */
export const paletteOf = (skin: Skin, posed: ReadonlyArray<Posed>): Float32Array => {
  const palette = new Float32Array(skin.jointNodes.length * 16)
  const joint = mat4.create()
  skin.jointNodes.forEach((node, index) => {
    const inverse = skin.inverseBind.subarray(index * 16, index * 16 + 16)
    const transform = posed[node]
    if (transform === undefined) throw new RangeError("Missing joint node " + node)
    palette.set(mat4.multiply(joint, transform.matrix, inverse), index * 16)
  })
  return palette
}

/** gl-matrix uses columns, Space places rows. File fitting follows the pose. */
export const localPlacement = (mesh: Mesh, m: ReadonlyMat4): M.Affine => {
  const local = [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]]
  const fit = mesh.scene?.fit
  return fit === undefined ? local : M.compose(fit, local)
}

export const nodePlacement = <const P extends Pose>(
  mesh: Mesh,
  name: string,
  controls?: CheckedPose<P>,
): Result.Result<(point: Vec3) => Vec3, InvalidPartError> =>
  Result.flatMap(pose(mesh, controls ?? {}, "model"), (posed) => {
    const nodes = mesh.scene?.nodes ?? []
    const node = posed.nodes[nodes.findIndex((n) => n.name === name)]
    if (node === undefined) {
      return Result.fail(
        unknown(
          "model",
          name,
          nodes.map((n) => n.name),
        ),
      )
    }
    const matrix = localPlacement(mesh, node.matrix)
    return Result.succeed((point: Vec3) => M.point(matrix, point))
  })
