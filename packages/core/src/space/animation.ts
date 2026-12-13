import { quat } from "gl-matrix"
import * as Result from "effect/Result"
import type { Mesh, Pose, Track } from "../space.ts"
import { InvalidPartError } from "./errors.ts"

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
  return between(track.path, key(index), key(index + 1), t)
}

type Values = ReadonlyArray<number>
type Channels = Record<Track["path"], Values>

const between = (path: Track["path"], from: Values, to: Values, t: number): Values => {
  if (path !== "rotation") return from.map((value, k) => value + ((to[k] ?? 0) - value) * t)
  const [ax = 0, ay = 0, az = 0, aw = 1] = from
  const [bx = 0, by = 0, bz = 0, bw = 1] = to
  return Array.from(quat.slerp(quat.create(), quat.fromValues(ax, ay, az, aw), quat.fromValues(bx, by, bz, bw), t))
}

export interface SampledClip {
  readonly clip: string
  /** Seconds into the clip after looping or holding. */
  readonly time: number
  /** Requested influence before normalization, subtree layers and explicit edits. */
  readonly weight: number
  /** Root of the affected subtree. Absent for a whole-model mix. */
  readonly root?: string
  /** Tracks in scope, including those at weight zero or overridden later. */
  readonly matchedTracks: number
}

type Play = NonNullable<Pose["animation"]>
interface Sum {
  weight: number
  value: Values
}

// A clip that doesn't key a channel never dilutes it. Accumulate a weighted
// average per channel, then leave any unused influence to the incoming pose.
const mixer = () => {
  const sums = new Map<Channels, Map<Track["path"], Sum>>()
  const add = (channels: Channels, path: Track["path"], value: Values, weight: number) => {
    let node = sums.get(channels)
    if (!node) {
      node = new Map()
      sums.set(channels, node)
    }
    const sum = node.get(path)
    if (!sum) node.set(path, { value, weight })
    else {
      sum.weight += weight
      sum.value = between(path, sum.value, value, weight / sum.weight)
    }
  }
  const apply = () => {
    for (const [channels, paths] of sums) {
      for (const [path, { weight, value }] of paths) {
        channels[path] = weight >= 1 ? value : between(path, channels[path], value, weight)
      }
    }
  }
  return { add, apply }
}

const clipTime = (seconds: number, duration: number, loop = true) => {
  if (!loop) return Math.max(0, Math.min(seconds, duration))
  if (duration <= 0) return 0
  const offset = seconds % duration
  return offset < 0 ? offset + duration : offset || 0
}

export const animate = (mesh: Mesh, controls: Pose, at: string) => {
  const nodes = mesh.scene?.nodes ?? []
  const clips = mesh.scene?.clips ?? {}
  const moved = nodes.map((node): Channels => ({
    translation: node.translation,
    rotation: node.rotation,
    scale: node.scale,
    weights: node.morphs?.map(({ weight }) => weight) ?? [],
  }))
  const animations: Array<SampledClip> = []
  const layer = (play: Play, path: string, root?: number) => {
    const samples = "clip" in play ? [play] : play
    const mix = samples.length > 1 ? mixer() : undefined
    const name = root === undefined ? undefined : nodes[root]?.name
    const includes = (index: number) => {
      if (root === undefined) return true
      // Nodes are in parent order. Siblings need not be adjacent.
      while (index > root) {
        const parent = nodes[index]?.parent ?? -1
        if (parent >= index) return false
        index = parent
      }
      return index === root
    }
    for (const [i, { clip: key, time, loop, weight = 1 }] of samples.entries()) {
      const clip = Object.hasOwn(clips, key) ? clips[key] : undefined
      const here = "clip" in play ? path : `${path}[${i}]`
      const invalid = (issue: string, suffix = "") =>
        new InvalidPartError({ at: here + suffix, field: "animation", named: key, issue })
      if (!clip) return invalid(`The model has no clip "${key}"; it has ${Object.keys(clips).join(", ") || "none"}`)
      if (!Number.isFinite(time)) return invalid("Give the clip a finite time in seconds", ".time")
      if (!(weight >= 0 && weight <= 1)) return invalid("Give the clip a weight from 0 to 1", ".weight")
      const t = clipTime(time, clip.duration, loop)
      let matchedTracks = 0
      for (const track of clip.tracks) {
        const { node, path } = track
        const channels = moved[node]
        if (!channels || !includes(node)) continue
        matchedTracks++
        if (weight === 0) continue
        const value = sample(track, t, channels[path].length)
        if (mix) mix.add(channels, path, value, weight)
        else channels[path] = weight === 1 ? value : between(path, channels[path], value, weight)
      }
      animations.push({ clip: key, time: t, weight, matchedTracks, ...(name === undefined ? {} : { root: name }) })
    }
    mix?.apply()
    return undefined
  }
  if (controls.animation !== undefined) {
    const error = layer(controls.animation, at + ".animation")
    if (error) return Result.fail(error)
  }
  const edits = controls.nodes
  if (edits !== undefined) {
    for (const [index, { name }] of nodes.entries()) {
      const play = Object.hasOwn(edits, name) ? edits[name]?.animation : undefined
      if (play === undefined) continue
      const error = layer(play, at + ".nodes." + name + ".animation", index)
      if (error) return Result.fail(error)
    }
  }
  return Result.succeed({ moved, animations })
}
