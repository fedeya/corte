import * as Cause from "effect/Cause"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as V from "@corte/runtime/Vector"

const Point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
type Point = typeof Point.Type
const Length = Schema.Finite.check(Schema.isGreaterThan(0))
const BendAngle = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 180 }))

/**
 * Inputs to {@link reach}, also a schema for decoding a chain and its target from data. The two
 * lengths are positive and ordered from root to tip. All points and lengths use the same drawing
 * space, in pixels with +x right and +y down. Looking from root to target, `bend` picks the side of
 * the joint. `jointAngle` limits the change of direction between the links in degrees. Zero is
 * straight, 180 is folded back, and omitting the limits allows that whole range.
 *
 * @category models
 */
export const ReachOptions = Schema.Struct({
  root: Point,
  lengths: Schema.Tuple([Length, Length]),
  target: Point,
  bend: Schema.Literals(["left", "right"]),
  jointAngle: Schema.optionalKey(
    Schema.Struct({ min: BendAngle, max: BendAngle }).check(
      Schema.makeFilter(({ min, max }) => min <= max || "jointAngle.min must be at most jointAngle.max"),
    ),
  ),
})

/**
 * The two-link chain and target that {@link ReachOptions} validates for {@link reach}.
 *
 * @category models
 */
export type ReachOptions = typeof ReachOptions.Type

/**
 * A two-link pose, in the input points' space. `rotations` gives the absolute clockwise heading of
 * each link from +x, in degrees, in root-to-tip order. Place artwork at the start of each link, with
 * its pivot there. `reached` reports contact with the requested target.
 *
 * @category models
 */
export interface Pose {
  readonly joint: Point
  readonly end: Point
  readonly rotations: readonly [first: number, second: number]
  readonly reached: boolean
}

const decode = Schema.decodeUnknownResult(ReachOptions)
const degrees = (x: number, y: number): number => (Math.atan2(y, x) * 180) / Math.PI

/**
 * Poses two links of fixed length to put their tip at `target`, or at the nearest reachable point
 * along that direction. When the root and target coincide, +x supplies the direction of reach.
 * On a path through the root the direction can reverse as the target crosses it. The same arguments
 * give the same pose whether a frame is rendered on its own or in sequence.
 * Throws `IllegalArgumentError` for invalid input or a pose outside finite drawing coordinates.
 *
 * ```ts
 * import { Kinematics } from "corte-video"
 *
 * export const pose = Kinematics.reach({
 *   root: { x: 120, y: 160 },
 *   lengths: [50, 50],
 *   target: { x: 200, y: 160 },
 *   bend: "left",
 *   jointAngle: { min: 5, max: 145 },
 * })
 * ```
 *
 * @category solvers
 */
export const reach = (options: ReachOptions): Pose => {
  const decoded = decode(options)
  if (Result.isFailure(decoded)) throw new Cause.IllegalArgumentError(`Kinematics.reach: ${decoded.failure.message}`)
  const { root, lengths, target, bend, jointAngle } = decoded.success
  const x = target.x - root.x
  const y = target.y - root.y
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Cause.IllegalArgumentError("Kinematics.reach: root and target are too far apart for finite coordinates")
  }

  const scale = Math.max(...lengths)
  const first = lengths[0] / scale
  const second = lengths[1] / scale
  const folded = Math.abs(first - second)
  const straight = first + second
  // The half-angle form keeps the short side of the triangle accurate near a full fold.
  const reachAt = (angle: number) => {
    if (angle === 0) return straight
    if (angle === 180) return folded
    const halfCos = angle > 90 ? Math.sin(((180 - angle) * Math.PI) / 360) : Math.cos((angle * Math.PI) / 360)
    return Math.hypot(folded, 2 * Math.sqrt(first * second) * halfCos)
  }
  const minimum = jointAngle?.min ?? 0
  const maximum = jointAngle?.max ?? 180
  const nearest = reachAt(maximum)
  const farthest = reachAt(minimum)
  const offset = Math.max(Math.abs(x), Math.abs(y))
  const aimX = offset === 0 ? 1 : x / offset
  const aimY = offset === 0 ? 0 : y / offset
  const aimLength = Math.hypot(aimX, aimY)
  const forwardX = aimX / aimLength
  const forwardY = aimY / aimLength
  const requested = (offset / scale) * aimLength
  const distance = Math.min(farthest, Math.max(nearest, requested))
  // Normalizing the lengths and the target can round an exact boundary in opposite directions.
  const tolerance = 4 * Number.EPSILON * Math.max(distance, requested)
  const reached = Number.isFinite(requested) && Math.abs(distance - requested) <= tolerance

  // Project the joint onto the direction of reach where the link-length circles intersect.
  const along =
    distance === straight
      ? first
      : distance === 0
        ? 0
        : distance === folded
          ? first >= second
            ? first
            : -first
          : (distance + ((first - second) / distance) * straight) / 2
  const clampedAngle = requested >= farthest ? minimum : requested <= nearest ? maximum : undefined
  // At an angle limit the triangle's base can round to a fully straight or folded distance.
  // Its area still gives the joint's height through the sine of the specified angle.
  const height =
    clampedAngle !== undefined && distance > 0
      ? ((first * second) / distance) * Math.sin((Math.min(clampedAngle, 180 - clampedAngle) * Math.PI) / 180)
      : Math.sqrt(Math.max(0, (first - Math.abs(along)) * (first + Math.abs(along))))
  const across = bend === "left" ? -height : height
  const jointX = along * forwardX - across * forwardY
  const jointY = along * forwardY + across * forwardX
  const joint = { x: root.x + jointX * scale, y: root.y + jointY * scale }
  const end = reached ? target : { x: root.x + forwardX * distance * scale, y: root.y + forwardY * distance * scale }
  if (!Number.isFinite(joint.x) || !Number.isFinite(joint.y) || !Number.isFinite(end.x) || !Number.isFinite(end.y)) {
    throw new Cause.IllegalArgumentError("Kinematics.reach: the pose lies outside finite drawing coordinates")
  }
  const remaining = distance - along
  return {
    joint,
    end: { x: end.x, y: end.y },
    rotations: [
      degrees(jointX, jointY),
      degrees(remaining * forwardX + across * forwardY, remaining * forwardY - across * forwardX),
    ],
    reached,
  }
}

// Chains in space. The joints between links bend in one plane, the plane through the root, the
// target and the way the chain bends, so the chain's shape is one number: how far it curls. The
// solver finds the least curl that puts the tip at the target's distance, then turns the chain
// round its root to face it.

const Vec3 = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
type Vec3 = typeof Vec3.Type
const direction = (what: string, example: string) =>
  Vec3.check(Schema.makeFilter((v) => Math.hypot(...v) > 0 || `${what} has no length: give a direction, as ${example}`))
const Turn = Schema.Finite.check(Schema.isBetween({ minimum: -180, maximum: 180 }))

/**
 * A point a chain's tip holds to on a surface, from `Space.surfacePoint`: the `point` on the
 * surface, the `normal` the surface faces there, and the tip's `clearance`, how far it stays off
 * the surface along the normal. A fingertip's pad of radius 0.08 rests on a key with a clearance
 * of 0.08; a larger clearance hovers, a negative one presses in. Leave it out for 0. The normal's
 * length doesn't count, only its direction.
 *
 * @category models
 */
export const Contact = Schema.Struct({
  point: Vec3,
  normal: direction("A contact's normal", "[0, 1, 0] for a surface that faces up"),
  clearance: Schema.optionalKey(Schema.Finite),
})

/**
 * A point a chain's tip holds to on a surface, as {@link Contact} validates it.
 *
 * @category models
 */
export type Contact = typeof Contact.Type

const JointAngle = Schema.Struct({ min: Turn, max: Turn }).check(
  Schema.makeFilter(
    ({ min, max }) =>
      min <= max ||
      `jointAngle.min (${min}) is above jointAngle.max (${max}): give the least bend first, as { min: 0, max: 100 }`,
  ),
)
const Link = Schema.Struct({
  length: Length,
  jointAngle: Schema.optionalKey(JointAngle),
  share: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
})
const FirstLink = Schema.Struct({
  length: Length,
  jointAngle: Schema.optionalKey(Schema.Never),
  share: Schema.optionalKey(Schema.Never),
})

/**
 * Inputs to {@link reach3D}, also a schema for decoding a chain and its target from data. All
 * points and directions share one space, the world's or a group's, and the pose comes back in it.
 *
 * - `root` is where the first link starts: a knuckle, a hip, a gripper's wrist.
 * - `links` go from the root to the tip, each with its `length`. Every link after the first meets
 *   the one before it at a joint: its `jointAngle` limits how far that joint bends, in degrees, `0`
 *   straight and `180` folded back, `-180` to `180` with the limits left out; a negative angle bends
 *   it the other way, as a finger's last joint gives a little. Its `share` is how much of the
 *   chain's bend it takes, against the other joints' shares, `1` each by default: a finger's last
 *   joint bends about two thirds as far as the middle one, a share of `0.67`. A joint with no share
 *   stays at the bend nearest straight its limits allow.
 * - `bend` is the way the joints point, a direction: a knee bends forward, a knuckle up. Only the
 *   part of it across the line from the root to the target counts.
 * - `target` is a point, or a {@link Contact} on a surface, which puts the tip its `clearance` off
 *   the surface along its normal and reports how far the tip is from that, along the surface and
 *   off it.
 *
 * @category models
 */
export const Reach3DOptions = Schema.Struct({
  root: Vec3,
  links: Schema.TupleWithRest(Schema.Tuple([FirstLink]), [Link]),
  bend: direction("`bend`", "[0, 1, 0] for joints that point up"),
  target: Schema.Union([Vec3, Contact]),
})

/**
 * The chain and target that {@link Reach3DOptions} validates for {@link reach3D}.
 *
 * @category models
 */
export type Reach3DOptions = typeof Reach3DOptions.Type

/**
 * Where a link lies, as a placement for the parts drawn on it: `position` at its start, its own
 * +y along the link to its end, `length` away, and its +z the way its joints point, the side a
 * nail or a kneecap is on. `rotation` turns it as a `Space.Placement`'s does, so
 * `h.group.placement(link)` carries the parts drawn on a link in its own axes, from the space the
 * chain was solved in.
 *
 * @category models
 */
export interface Link3D {
  readonly position: Vec3
  readonly rotation: Vec3
  readonly length: number
}

/**
 * How a joint between two links is bent: its `angle` in degrees, `0` straight, and the stop it
 * rests on, `"min"` or `"max"`, when its `jointAngle` holds it there.
 *
 * @category models
 */
export interface Joint3D {
  readonly angle: number
  readonly stop?: "min" | "max"
}

/**
 * A chain posed by {@link reach3D}, in the space its inputs were given in.
 *
 * - `points` run from the root through each joint to the tip, one more than the links: for a tube
 *   through them, or spheres on the joints.
 * - `links` place parts along each link, root to tip, as {@link Link3D} says.
 * - `joints` say how each joint between two links is bent, and which rest on a stop.
 * - `reached` says the tip is on the target. When it isn't, the chain is the pose of its links
 *   nearest the target, straight toward a target too far or curled as tight as its limits let it
 *   toward one too near, and `miss` is how far the tip is from the target. No link stretches.
 * - `contact`, with a contact for a target, splits that distance: `gap` is how far the tip is off
 *   its target along the surface's normal, more than its clearance where positive and less, into
 *   the surface, where negative; `slip` is how far it is from it across the surface.
 *
 * @category models
 */
export interface Pose3D {
  readonly points: readonly [Vec3, ...Array<Vec3>]
  readonly links: ReadonlyArray<Link3D>
  readonly joints: ReadonlyArray<Joint3D>
  readonly reached: boolean
  readonly miss: number
  readonly contact?: { readonly gap: number; readonly slip: number }
}

const decode3D = Schema.decodeUnknownResult(Reach3DOptions)
const add = (a: Vec3, b: Vec3, scale = 1): Vec3 => [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale]
const scaled = (a: Vec3, scale: number): Vec3 => [a[0] * scale, a[1] * scale, a[2] * scale]
// A direction square to `axis`, one long, from whichever world axis lies least along it.
const across = (axis: Vec3): Vec3 => {
  const [x, y, z] = [Math.abs(axis[0]), Math.abs(axis[1]), Math.abs(axis[2])]
  const pick: Vec3 = x <= y && x <= z ? [1, 0, 0] : y <= z ? [0, 1, 0] : [0, 0, 1]
  return V.unit(add(pick, axis, -V.dot(pick, axis)))
}

/**
 * Poses a chain of links of fixed lengths, in 3D, to put its tip on `target`, bending its joints
 * toward `bend` and within their limits, or as near as it can. The joints bend in one plane, the
 * plane through the root, the target and `bend`, and the chain curls the least that puts the tip at
 * the target's distance: a target that comes nearer curls it further, one that moves round the
 * root turns it there. The same arguments give the same pose whether a frame is drawn on its own,
 * out of order or in between two others. A `bend` along the line from the root to the target says
 * no plane, and the chain bends square to it, toward a world axis.
 * Throws `IllegalArgumentError` for invalid input or a pose outside finite coordinates.
 *
 * ```ts
 * import { Kinematics, Space } from "corte-video"
 *
 * // A fingertip with a pad 0.08 across holding to the top of a key: its knuckle, three
 * // links, joints that point up and a last joint that bends two thirds as far as the middle one.
 * const top = Space.surfacePoint([{ position: [0, 0.1, 0], rotation: [3, 0, 0] }])({
 *   point: [0, 0.05, 0.4],
 *   normal: [0, 1, 0],
 * })
 * export const finger = Kinematics.reach3D({
 *   root: [0, 0.45, 0.85],
 *   links: [{ length: 0.24 }, { length: 0.15, jointAngle: { min: 0, max: 105 } }, {
 *     length: 0.11,
 *     jointAngle: { min: -10, max: 80 },
 *     share: 0.67,
 *   }],
 *   bend: [0, 1, 0.4],
 *   target: { ...top, clearance: 0.04 },
 * })
 * // finger.points, for a tube; finger.contact.gap and finger.contact.slip, to check it holds.
 * ```
 *
 * @category solvers
 */
export const reach3D = (options: Reach3DOptions): Pose3D => {
  const decoded = decode3D(options)
  if (Result.isFailure(decoded)) {
    throw new Cause.IllegalArgumentError(`Kinematics.reach3D: ${decoded.failure.message}`)
  }
  const { root, links, bend, target } = decoded.success
  const normal = "point" in target ? V.unit(target.normal) : undefined
  const goal = "point" in target ? add(target.point, V.unit(target.normal), target.clearance ?? 0) : target
  const toward = V.subtract(goal, root)
  const distance = Math.hypot(...toward)
  if (!Number.isFinite(distance)) {
    throw new Cause.IllegalArgumentError(
      "Kinematics.reach3D: root and target are too far apart for finite coordinates",
    )
  }

  // Each joint's bend as the chain curls by `s`: its share of it, held between its limits.
  const joints = links.slice(1).map((link) => ({
    share: link.share ?? 1,
    min: link.jointAngle?.min ?? -180,
    max: link.jointAngle?.max ?? 180,
  }))
  const bends = (s: number) => joints.map(({ share, min, max }) => Math.min(max, Math.max(min, share * s)))
  // The chain laid in its plane from the origin along +x, each joint turning it clockwise, so
  // the joints stand out on the +y side of the line from its root to its tip.
  const laid = (angles: ReadonlyArray<number>) => {
    const points: Array<readonly [number, number]> = [[0, 0]]
    const headings: Array<number> = []
    let [x, y, heading] = [0, 0, 0]
    links.forEach((link, index) => {
      if (index > 0) heading -= ((angles[index - 1] ?? 0) * Math.PI) / 180
      x += link.length * Math.cos(heading)
      y += link.length * Math.sin(heading)
      points.push([x, y])
      headings.push(heading)
    })
    return { points, headings, reach: Math.hypot(x, y) }
  }
  const reachAt = (s: number) => laid(bends(s)).reach

  // The curl runs from every joint on its least bend to every joint on its most.
  const curling = joints.filter(({ share }) => share > 0)
  const lowest = Math.min(0, ...curling.map(({ min, share }) => min / share))
  const highest = Math.max(0, ...curling.map(({ max, share }) => max / share))
  const start = Math.min(highest, Math.max(lowest, 0))
  const total = links.reduce((sum, link) => sum + link.length, 0)
  const samples = 128
  // Look for the target's distance curling toward `bend` first, then the other way, and keep the
  // least curl that reaches it; with none, the curl whose tip comes nearest.
  const search = (from: number, to: number) => {
    let [a, ra] = [from, reachAt(from) - distance]
    if (ra === 0) return a
    for (let step = 1; step <= samples; step++) {
      const b = from + ((to - from) * step) / samples
      const rb = reachAt(b) - distance
      if (rb === 0) return b
      if (Math.sign(ra) !== Math.sign(rb)) {
        let [lo, hi, rlo] = [a, b, ra]
        for (let i = 0; i < 200 && lo !== hi; i++) {
          const mid = (lo + hi) / 2
          if (mid === lo || mid === hi) break
          const rm = reachAt(mid) - distance
          if (rm === 0) return mid
          if (Math.sign(rm) === Math.sign(rlo)) [lo, rlo] = [mid, rm]
          else hi = mid
        }
        return Math.abs(rlo) <= Math.abs(reachAt(hi) - distance) ? lo : hi
      }
      ;[a, ra] = [b, rb]
    }
    return undefined
  }
  const nearest = () => {
    let [best, error] = [start, Math.abs(reachAt(start) - distance)]
    for (const [from, to] of [
      [start, highest],
      [start, lowest],
    ] as const) {
      for (let step = 1; step <= samples; step++) {
        const s = from + ((to - from) * step) / samples
        const e = Math.abs(reachAt(s) - distance)
        if (e < error) [best, error] = [s, e]
      }
    }
    return best
  }
  const curl = search(start, highest) ?? (lowest < start ? search(start, lowest) : undefined) ?? nearest()
  const angles = bends(curl)
  const flat = laid(angles)

  // The plane: `forward` from the root to the target, `side` the part of `bend` across it.
  const forward = distance > 0 ? V.unit(toward) : across(V.unit(bend))
  const leaning = add(bend, forward, -V.dot(bend, forward))
  const side = Math.hypot(...leaning) > 1e-9 * Math.hypot(...bend) ? V.unit(leaning) : across(forward)
  // Turn the laid chain round its root so its tip lies along `forward` and its joints toward `side`:
  // the laid +x goes to `along` and +y to `up`.
  const [tx, ty] = flat.points.at(-1) ?? [0, 0]
  const aim = flat.reach > 0 ? Math.atan2(ty, tx) : 0
  const along = add(scaled(forward, Math.cos(aim)), side, -Math.sin(aim))
  const up = add(scaled(forward, Math.sin(aim)), side, Math.cos(aim))
  const points = flat.points.map(([x, y], index): Vec3 => (index === 0 ? root : add(add(root, along, x), up, y)))
  if (!points.every((point) => point.every(Number.isFinite))) {
    throw new Cause.IllegalArgumentError("Kinematics.reach3D: the pose lies outside finite coordinates")
  }
  const placed = links.map((link, index): Link3D => {
    const heading = flat.headings[index] ?? 0
    const [c, s] = [Math.cos(heading), Math.sin(heading)]
    const y = V.unit(add(scaled(along, c), up, s))
    const z = V.unit(add(scaled(up, c), along, -s))
    return { position: points[index] ?? root, rotation: V.turnsOf([V.cross(y, z), y, z]), length: link.length }
  })
  const off = V.subtract(points.at(-1) ?? root, goal)
  const gap = normal === undefined ? 0 : V.dot(off, normal)
  return {
    points: [root, ...points.slice(1)],
    links: placed,
    joints: angles.map((angle, index): Joint3D => {
      const limits = joints[index]
      if (limits !== undefined && angle === limits.max) return { angle, stop: "max" }
      if (limits !== undefined && angle === limits.min) return { angle, stop: "min" }
      return { angle }
    }),
    reached: Math.abs(flat.reach - distance) <= 1e-9 * Math.max(total, distance),
    miss: Math.hypot(...off),
    ...(normal !== undefined && { contact: { gap, slip: Math.hypot(...add(off, normal, -gap)) } }),
  }
}
