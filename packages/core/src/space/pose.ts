import { mat4, quat, type ReadonlyMat4 } from "gl-matrix"
import * as Result from "effect/Result"
import { InvalidPartError } from "./errors.ts"
import * as M from "./math.ts"
import type * as Types from "effect/Types"
import type { Mesh, Skin, Pose, Track, Vec3 } from "../space.ts"

// Rigid nodes and skin joints share one pose. Sample as glTF specifies with steps, straight lines with turns along the shorter arc, or cubic splines
// by the tangents each key holds.

/**
 * A cubic spline's value between two keys `span` seconds apart, `t` of the way, as glTF's
 * Hermite spline: each key holds an in-tangent, its value and an out-tangent, in that order.
 */
const spline = (
  values: Float32Array,
  size: number,
  from: number,
  to: number,
  span: number,
  t: number,
): Array<number> => {
  const [t2, t3] = [t * t, t * t * t]
  const [h00, h10, h01, h11] = [2 * t3 - 3 * t2 + 1, t3 - 2 * t2 + t, -2 * t3 + 3 * t2, t3 - t2]
  const at = (key: number, part: number, k: number) => values[(key * 3 + part) * size + k] ?? 0
  return Array.from(
    { length: size },
    (_, k) => h00 * at(from, 1, k) + h10 * span * at(from, 2, k) + h01 * at(to, 1, k) + h11 * span * at(to, 0, k),
  )
}

/** A track's value at `time`, held at its first and last keys outside them. */
const sample = (track: Track, time: number, size: number): ReadonlyArray<number> => {
  const { times, values, interpolation } = track
  const cubic = interpolation === "CUBICSPLINE"
  // A cubic spline's keys hold an in-tangent, the value and an out-tangent: the value is the middle.
  const key = (index: number) =>
    Array.from({ length: size }, (_, k) => values[(cubic ? (index * 3 + 1) * size : index * size) + k] ?? 0)
  const last = times.length - 1
  if (last < 0) return key(0)
  if (time <= (times[0] ?? 0)) return key(0)
  if (time >= (times[last] ?? 0)) return key(last)
  let index = 0
  while (index < last && (times[index + 1] ?? 0) <= time) index++
  if (interpolation === "STEP") return key(index)
  const span = Math.max(1e-9, (times[index + 1] ?? 0) - (times[index] ?? 0))
  const t = (time - (times[index] ?? 0)) / span
  if (cubic) {
    const value = spline(values, size, index, index + 1, span, t)
    if (track.path !== "rotation") return value
    const [x = 0, y = 0, z = 0, w = 1] = value
    return Array.from(quat.normalize(quat.create(), quat.fromValues(x, y, z, w)))
  }
  const [from, to] = [key(index), key(index + 1)]
  if (track.path !== "rotation") return from.map((value, k) => value + ((to[k] ?? 0) - value) * t)
  const [ax = 0, ay = 0, az = 0, aw = 1] = from
  const [bx = 0, by = 0, bz = 0, bw = 1] = to
  return Array.from(quat.slerp(quat.create(), quat.fromValues(ax, ay, az, aw), quat.fromValues(bx, by, bz, bw), t))
}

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
export type AnimationInput<A> = A & (Exact<Play, NonNullable<A>> | undefined)
export type NodeInput<E> = E & { [K in keyof E]: Exact<Patch, NonNullable<E[K]>> | undefined }
type ExactEdits<E> = { [K in keyof E]: Exact<Edits[string], E[K]> }
export type CheckedPose<P extends Pose> = P &
  Exact<Pose, P> & {
    readonly animation?: Exact<Play, NonNullable<P["animation"]>>
    readonly nodes?: ExactEdits<NonNullable<P["nodes"]>>
  }

export interface Posed {
  readonly weights: ReadonlyArray<number>
  readonly matrix: ReadonlyMat4
  readonly deformationAxes?: ReadonlyMat4
  readonly visible: boolean
}

const unknown = (at: string, field: "nodes" | "animation", named: string, available: ReadonlyArray<string>) =>
  new InvalidPartError({
    at: at + "." + field,
    field,
    named,
    issue: `The model has no ${field === "nodes" ? "node" : "clip"} "${named}"; it has ${available.join(", ") || "none"}`,
  })

/** Solve in parent order. Both rigid surfaces and joints read the same transforms. */
export const pose = (
  mesh: Mesh,
  { animation, nodes: edits }: Pose,
  at: string,
): Result.Result<ReadonlyArray<Posed>, InvalidPartError> => {
  const nodes = mesh.scene?.nodes ?? []
  const clips = mesh.scene?.clips ?? {}
  const clip = animation !== undefined && Object.hasOwn(clips, animation.clip) ? clips[animation.clip] : undefined
  if (animation !== undefined && clip === undefined) {
    return Result.fail(unknown(at, "animation", animation.clip, Object.keys(clips)))
  }
  if (edits !== undefined) {
    const names = new Set(nodes.map((node) => node.name))
    for (const key of Object.keys(edits)) if (!names.has(key)) return Result.fail(unknown(at, "nodes", key, [...names]))
  }
  const moved = nodes.map((node): Record<Track["path"], ReadonlyArray<number>> => ({
    translation: node.translation,
    rotation: node.rotation,
    scale: node.scale,
    weights: node.morphs?.map(({ weight }) => weight) ?? [],
  }))
  if (clip !== undefined && animation !== undefined) {
    const { time, loop } = animation
    const t = loop === false ? time : clip.duration > 0 ? ((time % clip.duration) + clip.duration) % clip.duration : 0
    for (const track of clip.tracks) {
      const node = moved[track.node]
      if (node !== undefined) node[track.path] = sample(track, t, node[track.path].length)
    }
  }
  const posed: Array<Posed> = []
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
    const [tx = 0, ty = 0, tz = 0] = edit?.position ?? current?.translation ?? []
    const [x = 0, y = 0, z = 0, w = 1] = current?.rotation ?? []
    const rotation =
      edit?.rotation === undefined
        ? quat.fromValues(x, y, z, w)
        : quat.fromEuler(quat.create(), ...edit.rotation, "zyx")
    const scale = edit?.scale ?? current?.scale ?? []
    const [sx = 1, sy = 1, sz = 1] = typeof scale === "number" ? [scale, scale, scale] : scale
    const local = mat4.fromRotationTranslationScale(mat4.create(), rotation, [tx, ty, tz], [sx, sy, sz])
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
      ...(deformationAxes === undefined ? {} : { deformationAxes }),
      matrix: parent === undefined ? local : mat4.multiply(mat4.create(), parent.matrix, local),
      visible: parent?.visible !== false && edit?.visible !== false,
    })
  }
  return Result.succeed(posed)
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
    const node = posed[nodes.findIndex((n) => n.name === name)]
    if (node === undefined) {
      return Result.fail(
        unknown(
          "model",
          "nodes",
          name,
          nodes.map((n) => n.name),
        ),
      )
    }
    const matrix = localPlacement(mesh, node.matrix)
    return Result.succeed((point: Vec3) => M.point(matrix, point))
  })
