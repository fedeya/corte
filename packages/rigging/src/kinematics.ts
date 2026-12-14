import * as Arr from "effect/Array"
import * as Cause from "effect/Cause"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import * as V from "@corte/runtime/Vector"
import { SurfacePoint } from "@corte/core/Space"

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
  /** Where the first link starts, as a shoulder or a hip: a point in the drawing, +y down. */
  root: Point,
  /** The two links' lengths, root first, in the drawing's pixels: they never stretch. */
  lengths: Schema.Tuple([Length, Length]),
  /** Where the tip should go, in the same drawing space as `root`. */
  target: Point,
  /** Which side of the line from the root to the target the joint goes, looking along it. */
  bend: Schema.Literals(["left", "right"]),
  /** How far the joint bends, `min` and `max` in degrees, 0 straight and 180 folded back. */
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
 * its pivot there. `reached` reports contact with the requested target, and `miss` how far `end`
 * is from it, `0` when reached.
 *
 * @category models
 */
export interface Pose {
  /** Where the two links meet: an elbow, a knee. */
  readonly joint: Point
  /** Where the tip is: a hand, a foot. Place what it holds here. */
  readonly end: Point
  /**
   * Each link's heading, clockwise from +x in degrees, root first: turn a drawing of a link round
   * its start by it.
   */
  readonly rotations: readonly [first: number, second: number]
  /** Whether the tip is on the target. */
  readonly reached: boolean
  /** How far the tip is from the target, 0 when it's on it. */
  readonly miss: number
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
    miss: reached ? 0 : Math.hypot(end.x - target.x, end.y - target.y),
  }
}

// Chains in space. The joints between links bend in one plane, the plane through the root, the
// target and the way the chain bends, so the chain's shape is one number: how far it curls. The
// solver finds the least curl that puts the tip at the target's distance, then turns the chain
// round its root to face it.

const Vec3 = SurfacePoint.fields.point
type Vec3 = typeof Vec3.Type
const lengthOf = (v: Vec3) => Math.hypot(v[0], v[1], v[2])
const Turn = Schema.Finite.check(Schema.isBetween({ minimum: -180, maximum: 180 }))

/**
 * A point on a surface a chain's tip holds to: a `Space.SurfacePoint`, its `point` and the
 * `normal` the surface faces there, with the tip's `clearance`, how far the tip stays off the
 * surface along the normal. A fingertip with a pad of radius 0.08 rests on a key with a clearance of
 * 0.08; a larger clearance hovers over it, a negative one presses into it. Leave it out for 0.
 * Give all three in the coordinates the chain is solved in: `Space.surfacePoint` with `in` gives
 * the surface of a moving part in those of the part the chain hangs from.
 *
 * @category models
 */
export const Contact = Schema.Struct({ ...SurfacePoint.fields, clearance: Schema.optionalKey(Schema.Finite) }).check(
  Schema.makeFilter(
    ({ normal }) =>
      lengthOf(normal) > 0 ||
      "A contact's normal has no length: give the way the surface faces, as [0, 1, 0] for one that faces up",
  ),
)

/**
 * A point on a surface a chain's tip holds to, as {@link Contact} validates it.
 *
 * @category models
 */
export type Contact = typeof Contact.Type

/**
 * A joint between two links: how far it can bend, `min` and `max` in degrees from `-180` to `180`,
 * `0` straight and positive toward the way the chain bends, and its `share` of the chain's bend.
 * The limits default to the whole range. A negative angle bends it the other way, as a finger's
 * last joint gives a little. The share, `1` by default, is against the other joints' shares: a
 * finger's last joint bends about two thirds as far as the one before it, a share of `0.67`. A joint
 * with no share stays at the bend nearest straight its limits allow.
 *
 * @category models
 */
export const Joint = Schema.Struct({
  min: Schema.optionalKey(Turn),
  max: Schema.optionalKey(Turn),
  share: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
}).check(
  Schema.makeFilter(
    ({ min = -180, max = 180 }) =>
      min <= max ||
      `A joint's min (${min}) is above its max (${max}): give the least bend first, as { min: 0, max: 100 }`,
  ),
)

/**
 * A joint between two links, as {@link Joint} validates it.
 *
 * @category models
 */
export type Joint = typeof Joint.Type

/**
 * Inputs to {@link reach3D}, also a schema for decoding a chain and its target from data. All
 * points and directions share one space, the coordinates of the part the chain hangs from, a
 * hand's for a finger, or the world's, and the pose comes back in it, so a chain solved in a hand's
 * coordinates is drawn inside the hand's group.
 *
 * - `root` is where the first link starts: a knuckle, a hip, a gripper's wrist.
 * - `lengths` go from the root to the tip, one for each link.
 * - `joints` are the joints between the links, one fewer than the links, root to tip, each a
 *   {@link Joint}. Leave them out for joints that bend all the way and share the bend equally.
 * - `bend` is the way the joints point, a direction: a knee bends forward, a knuckle up and back.
 *   Only the part of it across the line from the root to the target counts.
 * - `target` is a point, or a {@link Contact} on a surface, which puts the tip its `clearance` off
 *   the surface along its normal and reports how far the tip is from that, along the surface and
 *   off it.
 *
 * @category models
 */
export const Reach3DOptions = Schema.Struct({
  /** Where the first link starts: a knuckle, a hip, a gripper's wrist. */
  root: Vec3,
  /** The links' lengths from the root to the tip, one for each link. They never stretch. */
  lengths: Schema.NonEmptyArray(Length),
  /** The joints between the links, root to tip, one fewer than the links: how far each bends and its share. */
  joints: Schema.optionalKey(Schema.Array(Joint)),
  /** The way the joints point, a direction: a knee bends forward, a knuckle up and back. */
  bend: Vec3.check(
    Schema.makeFilter(
      (v) =>
        lengthOf(v) > 0 || "`bend` has no length: give the way the joints point, as [0, 1, 0] for joints that point up",
    ),
  ),
  /** Where the tip goes: a point, or a contact on a surface, which it holds its clearance off. */
  target: Schema.Union([Vec3, Contact]),
}).check(
  Schema.makeFilter(
    ({ lengths, joints }) =>
      joints === undefined ||
      joints.length === lengths.length - 1 ||
      `${lengths.length} links meet at ${lengths.length - 1} joints, but ${joints.length} are given: give one for each place two links meet, root to tip`,
  ),
)

/**
 * The lengths of a chain's links, root to tip: at least one.
 *
 * @category models
 */
export type Lengths = readonly [number, ...ReadonlyArray<number>]

/**
 * The chain and target that {@link Reach3DOptions} validates for {@link reach3D}, with as many
 * `joints` as the links leave room for when `lengths` is written out.
 *
 * @category models
 */
export type Reach3DOptions<L extends Lengths = Lengths> = Omit<typeof Reach3DOptions.Type, "lengths" | "joints"> & {
  /** The links' lengths from the root to the tip, one for each link. They never stretch. */
  readonly lengths: L
  /** The joints between the links, root to tip, one fewer than the links: how far each bends and its share. */
  readonly joints?: Between<L, Joint>
}

/** One for each place two links meet: one fewer than the lengths, when they're written out. */
type Between<L extends Lengths, A> = L extends readonly [number, ...infer Rest extends ReadonlyArray<number>]
  ? { readonly [K in keyof Rest]: A }
  : ReadonlyArray<A>
/** One for each link, when the lengths are written out. */
type Each<L extends Lengths, A> = { readonly [K in keyof L]: A }

/**
 * Where a link lies, as a placement for the parts drawn on it, in the coordinates the chain was
 * solved in: `position` at its start, its own +y along the link to its end, `length` away, and its
 * +z the way its joint points, the side a nail or a kneecap is on. `rotation` turns it as a
 * `Space.Placement`'s does, so a group's `.placement(link)` inside the group the chain was solved in
 * carries the parts drawn on a link in the link's own axes.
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
 * rests on, `"min"` or `"max"`, when its limits hold it there.
 *
 * @category models
 */
export interface Bent {
  readonly angle: number
  readonly stop?: "min" | "max"
}

/**
 * How far a tip is from its contact: `gap` along the surface's normal, more than its clearance
 * where positive and less, into the surface, where negative, and `slip` across the surface.
 *
 * @category models
 */
export interface ContactMiss {
  readonly gap: number
  readonly slip: number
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
 * - `contact`, with a contact for a target, splits that distance into a gap and a slip.
 *
 * @category models
 */
export interface Pose3D<L extends Lengths = Lengths> {
  /** The root, each joint and the tip, in order: a tube's points, or where to put a sphere on each joint. */
  readonly points: readonly [root: Vec3, ...Each<L, Vec3>]
  /** Each link as a placement, root to tip, for the parts drawn on it. */
  readonly links: Each<L, Link3D>
  /** How each joint is bent, and the stop it rests on, if any. */
  readonly joints: Between<L, Bent>
  /** Whether the tip is on the target. */
  readonly reached: boolean
  /** How far the tip is from the target: a key out of reach shows up here, since no link stretches. */
  readonly miss: number
  /** With a contact for a target: how far the tip is off the surface, `gap`, and along it, `slip`. */
  readonly contact?: ContactMiss
}

const decode3D = Schema.decodeUnknownResult(Reach3DOptions)
const add = (a: Vec3, b: Vec3, scale = 1): Vec3 => [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale]
const scaled = (a: Vec3, scale: number): Vec3 => [a[0] * scale, a[1] * scale, a[2] * scale]
// A direction square to `axis`, one long, from whichever axis lies least along it.
const across = (axis: Vec3): Vec3 => {
  const [x, y, z] = [Math.abs(axis[0]), Math.abs(axis[1]), Math.abs(axis[2])]
  const pick: Vec3 = x <= y && x <= z ? [1, 0, 0] : y <= z ? [0, 1, 0] : [0, 0, 1]
  return V.unit(add(pick, axis, -V.dot(pick, axis)))
}

// A zero bracketed by opposite signs, for either the reach error or its turning points.
const bisect = (value: (t: number) => number, a: number, b: number) => {
  const sign = Math.sign(value(a))
  for (let i = 0; i < 100; i++) {
    const mid = (a + b) / 2
    if (mid === a || mid === b) break
    const v = value(mid)
    if (v === 0) return mid
    if (Math.sign(v) === sign) a = mid
    else b = mid
  }
  return Math.abs(value(a)) <= Math.abs(value(b)) ? a : b
}

/**
 * Poses a chain of links of fixed lengths, in 3D, to put its tip on `target`, bending its joints
 * toward `bend` and within their limits, or as near as it can. The joints bend in one plane, the
 * plane through the root, the target and `bend`, and the chain curls the least that puts the tip at
 * the target's distance: a target that comes nearer curls it further, one that moves round the
 * root turns it there. The same arguments give the same pose whether a frame is drawn on its own,
 * out of order or in between two others. Near full stretch a little more reach straightens the
 * joints a lot, as any chain does, so leave a chain some bend where it holds a contact. A `bend`
 * along the line from the root to the target says no plane, and the chain bends square to it,
 * toward an axis.
 *
 * With a contact for a target, `contact` is always there. Throws `IllegalArgumentError` for
 * invalid input, saying what to write, or a pose outside finite coordinates.
 *
 * ```ts
 * import { Kinematics, Space } from "corte-video"
 *
 * // A fingertip with a pad 0.08 across holding to the top of a key on a tilted keyboard. The
 * // finger is solved in the hand's coordinates, to draw it inside the hand's group.
 * const keyboard: Space.Placement = { rotation: [6, 0, 0] }
 * const key: Space.Placement = { position: [0, 0.1, -0.7], hinge: { axis: [1, 0, 0], angle: 2, min: 0, max: 4 } }
 * const hand: Space.Placement = { position: [0, 0.55, 1.05], rotation: [-12, 0, 0] }
 * const top = Space.surfacePoint([keyboard, key], { in: [hand] })({ point: [0, 0, 0.95], normal: [0, 1, 0] })
 *
 * export const finger = Kinematics.reach3D({
 *   root: [0, 0, -0.5],
 *   lengths: [0.25, 0.16, 0.12],
 *   joints: [{ min: 0, max: 105 }, { min: -8, max: 85, share: 0.67 }],
 *   bend: [0, 1, 0.45],
 *   target: { ...top, clearance: 0.04 },
 * })
 * export const held = finger.reached && Math.abs(finger.contact.gap) < 1e-6 && finger.contact.slip < 1e-6
 * ```
 *
 * @category solvers
 */
export function reach3D<const L extends Lengths>(
  options: Reach3DOptions<L> & { readonly target: Contact },
): Pose3D<L> & { readonly contact: ContactMiss }
export function reach3D<const L extends Lengths>(options: Reach3DOptions<L>): Pose3D<L>
export function reach3D(options: Reach3DOptions): Pose3D {
  const decoded = decode3D(options)
  if (Result.isFailure(decoded)) {
    throw new Cause.IllegalArgumentError(`Kinematics.reach3D: ${decoded.failure.message}`)
  }
  const { root, lengths, joints: limits = [], bend, target } = decoded.success
  const normal = "point" in target ? V.unit(target.normal) : undefined
  const goal = "point" in target ? add(target.point, V.unit(target.normal), target.clearance ?? 0) : target
  const toward = V.subtract(goal, root)
  const distance = lengthOf(toward)
  if (!Number.isFinite(distance)) {
    throw new Cause.IllegalArgumentError("Kinematics.reach3D: root and target are too far apart for finite coordinates")
  }

  // Each joint's bend as the chain curls by `s`: its share of it, held between its limits.
  const joints = lengths
    .slice(1)
    .map((_, index) => ({
      share: limits[index]?.share ?? 1,
      min: limits[index]?.min ?? -180,
      max: limits[index]?.max ?? 180,
    }))
  const bends = (s: number) =>
    joints.map(({ share, min, max }) => {
      if (share === 0) return Math.min(max, Math.max(min, 0))
      if (s <= min / share) return min
      if (s >= max / share) return max
      return share * s
    })
  // The chain laid in its plane from the origin along +x, each joint turning it clockwise, so
  // the joints stand out on the +y side of the line from its root to its tip.
  const laid = (angles: ReadonlyArray<number>, change?: ReadonlyArray<number>) => {
    const points: Array<readonly [number, number]> = [[0, 0]]
    const headings: Array<number> = []
    let [x, y, heading] = [0, 0, 0]
    let [dx, dy, turn] = [0, 0, 0]
    lengths.forEach((length, index) => {
      if (index > 0) {
        heading -= ((angles[index - 1] ?? 0) * Math.PI) / 180
        turn -= change?.[index - 1] ?? 0
      }
      const u = length * Math.cos(heading)
      const v = length * Math.sin(heading)
      x += u
      y += v
      dx -= turn * v
      dy += turn * u
      points.push([x, y])
      headings.push(heading)
    })
    // The derivative of squared reach, up to a positive constant. It changes sign
    // at a fold even when the tip just touches the target radius and turns back.
    return { points, headings, reach: Math.hypot(x, y), slope: x * dx + y * dy }
  }
  const total = lengths.reduce((sum, length) => sum + length, 0)
  const straight = bends(0)
  let closest = straight
  let miss = Math.abs(laid(straight).reach - distance)
  // Split where a joint starts or stops turning. In each piece the angles vary
  // linearly. Search to each extremum before continuing past it, so two nearby
  // solutions between samples give the first one, and a near miss gets the best fold.
  const search = (direction: number) => {
    const stops = new Set<number>()
    for (const { share, min, max } of joints) {
      if (share === 0) continue
      for (const angle of [min, max]) if (angle * direction > 0) stops.add(angle / share)
    }
    let start = straight
    for (const stop of [...stops].sort((a, b) => direction * (a - b))) {
      const end = bends(stop)
      const change = end.map((angle, i) => angle - (start[i] ?? 0))
      const sweep = change.reduce((sum, angle) => sum + Math.abs(angle), 0)
      if (sweep === 0) continue
      const at = (t: number) => (t === 1 ? end : start.map((angle, i) => angle + t * (change[i] ?? 0)))
      const slope = (t: number) => laid(at(t), change).slope
      const error = (t: number) => laid(at(t)).reach - distance
      let from = 0
      let previous = error(from)
      const visit = (to: number) => {
        const next = error(to)
        if (next === 0) return at(to)
        if (Math.sign(previous) !== Math.sign(next)) return at(bisect(error, from, to))
        if (Math.abs(next) < miss) {
          closest = at(to)
          miss = Math.abs(next)
        }
        from = to
        previous = next
        return undefined
      }
      // Bound the last link's angular travel per interval independently of
      // the number of joints or how unevenly they share the curl.
      const steps = Math.max(2, Math.ceil(sweep / 5))
      let last = slope(0)
      for (let i = 1; i <= steps; i++) {
        const t = i / steps
        const next = slope(t)
        if (next === 0 || (last !== 0 && Math.sign(last) !== Math.sign(next))) {
          const turn = next === 0 ? t : bisect(slope, (i - 1) / steps, t)
          const found = visit(turn)
          if (found !== undefined) return found
        }
        last = next
      }
      const found = visit(1)
      if (found !== undefined) return found
      start = end
    }
    return undefined
  }
  const angles = miss === 0 ? straight : (search(1) ?? search(-1) ?? closest)
  const flat = laid(angles)

  // The plane: `forward` from the root to the target, `side` the part of `bend` across it.
  const forward = distance > 0 ? V.unit(toward) : across(V.unit(bend))
  const leaning = add(bend, forward, -V.dot(bend, forward))
  const side = lengthOf(leaning) > 1e-9 * lengthOf(bend) ? V.unit(leaning) : across(forward)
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
  const links = Arr.map(lengths, (length, index): Link3D => {
    const heading = flat.headings[index] ?? 0
    const [c, s] = [Math.cos(heading), Math.sin(heading)]
    const y = V.unit(add(scaled(along, c), up, s))
    const z = V.unit(add(scaled(up, c), along, -s))
    return { position: points[index] ?? root, rotation: V.turnsOf([V.cross(y, z), y, z]), length }
  })
  const off = V.subtract(points.at(-1) ?? root, goal)
  const gap = normal === undefined ? 0 : V.dot(off, normal)
  return {
    points: [root, ...Arr.map(lengths, (_, index) => points[index + 1] ?? root)],
    links,
    joints: angles.map((angle, index): Bent => {
      const limit = joints[index]
      if (limit !== undefined && angle === limit.max) return { angle, stop: "max" }
      if (limit !== undefined && angle === limit.min) return { angle, stop: "min" }
      return { angle }
    }),
    reached: Math.abs(flat.reach - distance) <= 1e-9 * Math.max(total, distance),
    miss: lengthOf(off),
    ...(normal !== undefined && { contact: { gap, slip: lengthOf(add(off, normal, -gap)) } }),
  }
}
