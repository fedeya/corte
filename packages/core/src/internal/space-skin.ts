import type { Clip, Skin, Track } from "../space.ts"

// A skeleton posed at a moment of a clip: every bone's turn, move and size from the clip's
// tracks, or its rest where the clip doesn't say, each bone placed on its parent, and every joint
// as the matrix that takes the mesh from where it was bound to where the bone is now.

type Quaternion = readonly [number, number, number, number]
type Matrix = ReadonlyArray<number>

/** A column-major 4 by 4 matrix from a move, a turn and a size. */
const compose = (t: ArrayLike<number>, q: Quaternion, s: ArrayLike<number>): Matrix => {
  const [x, y, z, w] = q
  const [sx = 1, sy = 1, sz = 1] = [s[0], s[1], s[2]]
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    t[0] ?? 0,
    t[1] ?? 0,
    t[2] ?? 0,
    1,
  ]
}

const multiply = (a: Matrix, b: ArrayLike<number>, into: Float32Array, at: number) => {
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += (a[k * 4 + row] ?? 0) * (b[column * 4 + k] ?? 0)
      into[at + column * 4 + row] = sum
    }
  }
}

const product = (a: Matrix, b: Matrix): Matrix => {
  const out = new Float32Array(16)
  multiply(a, b, out, 0)
  return Array.from(out)
}

/** A track's value at `time`: between its keys, linearly, turns along the shorter way. */
const sample = (track: Track, time: number): ReadonlyArray<number> => {
  const { times, values } = track
  const size = track.path === "rotation" ? 4 : 3
  // A cubic spline's keys hold an in-tangent, the value and an out-tangent: the value is the middle.
  const stride = track.interpolation === "CUBICSPLINE" ? size * 3 : size
  const offset = track.interpolation === "CUBICSPLINE" ? size : 0
  const key = (index: number) => Array.from({ length: size }, (_, k) => values[index * stride + offset + k] ?? 0)
  const last = times.length - 1
  if (last < 0) return key(0)
  if (time <= (times[0] ?? 0)) return key(0)
  if (time >= (times[last] ?? 0)) return key(last)
  let index = 0
  while (index < last && (times[index + 1] ?? 0) <= time) index++
  const [from, to] = [key(index), key(index + 1)]
  if (track.interpolation === "STEP") return from
  const t = (time - (times[index] ?? 0)) / Math.max(1e-9, (times[index + 1] ?? 0) - (times[index] ?? 0))
  if (track.path !== "rotation") return from.map((value, k) => value + ((to[k] ?? 0) - value) * t)
  const dot = from.reduce((sum, value, k) => sum + value * (to[k] ?? 0), 0)
  const sign = dot < 0 ? -1 : 1
  const mixed = from.map((value, k) => value + (sign * (to[k] ?? 0) - value) * t)
  const length = Math.hypot(...mixed) || 1
  return mixed.map((value) => value / length)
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
  const global: Array<Matrix | undefined> = bones.map(() => undefined)
  const place = (index: number, depth: number): Matrix => {
    const known = global[index]
    if (known !== undefined) return known
    const bone = moved[index]
    const parent = bones[index]?.parent ?? -1
    const local =
      bone === undefined
        ? compose([0, 0, 0], [0, 0, 0, 1], [1, 1, 1])
        : compose(
            bone.translation,
            [bone.rotation[0] ?? 0, bone.rotation[1] ?? 0, bone.rotation[2] ?? 0, bone.rotation[3] ?? 1],
            bone.scale,
          )
    const placed = parent < 0 || depth > 128 ? local : product(place(parent, depth + 1), local)
    global[index] = placed
    return placed
  }
  const palette = new Float32Array(skin.jointBones.length * 16)
  skin.jointBones.forEach((bone, joint) => {
    multiply(place(bone, 0), skin.inverseBind.subarray(joint * 16, joint * 16 + 16), palette, joint * 16)
  })
  return palette
}
