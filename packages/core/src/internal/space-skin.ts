import { mat4, quat, type ReadonlyMat4 } from "gl-matrix"
import type { Clip, Skin, Track } from "../space.ts"

// A skeleton posed at a moment of a clip: every bone's turn, move and size from the clip's
// tracks, or its rest where the clip doesn't say, each bone placed on its parent, and every joint
// as the matrix that takes the mesh from where it was bound to where the bone is now. Tracks are
// sampled as glTF says: steps, straight lines with turns along the shorter arc, or cubic splines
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
const sample = (track: Track, time: number): ReadonlyArray<number> => {
  const { times, values, interpolation } = track
  const size = track.path === "rotation" ? 4 : 3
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

/** The joints of `skin` at `time` seconds into `clip`, looping, or at rest without one: sixteen numbers a joint. */
export const pose = (skin: Skin, clip: Clip | undefined, time: number): Float32Array => {
  const { bones } = skin
  const moved = bones.map((bone) => ({
    translation: [...bone.translation],
    rotation: [...bone.rotation],
    scale: [...bone.scale],
  }))
  if (clip !== undefined) {
    const at = clip.duration > 0 ? ((time % clip.duration) + clip.duration) % clip.duration : 0
    for (const track of clip.tracks) {
      const bone = moved[track.bone]
      if (bone !== undefined) bone[track.path] = [...sample(track, at)]
    }
  }
  // Each bone on its parent's place; parents come before children once settled.
  const global: Array<ReadonlyMat4 | undefined> = bones.map(() => undefined)
  const place = (index: number, depth: number): ReadonlyMat4 => {
    const known = global[index]
    if (known !== undefined) return known
    const bone = moved[index]
    const parent = bones[index]?.parent ?? -1
    const [tx = 0, ty = 0, tz = 0] = bone?.translation ?? []
    const [x = 0, y = 0, z = 0, w = 1] = bone?.rotation ?? []
    const [sx = 1, sy = 1, sz = 1] = bone?.scale ?? []
    const local = mat4.fromRotationTranslationScale(mat4.create(), [x, y, z, w], [tx, ty, tz], [sx, sy, sz])
    const placed = parent < 0 || depth > 128 ? local : mat4.multiply(mat4.create(), place(parent, depth + 1), local)
    global[index] = placed
    return placed
  }
  const palette = new Float32Array(skin.jointBones.length * 16)
  const joint = mat4.create()
  skin.jointBones.forEach((bone, index) => {
    const inverse = skin.inverseBind.subarray(index * 16, index * 16 + 16)
    palette.set(mat4.multiply(joint, place(bone, 0), inverse), index * 16)
  })
  return palette
}
