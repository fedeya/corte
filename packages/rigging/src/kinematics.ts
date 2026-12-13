import * as Cause from "effect/Cause"
import * as Result from "effect/Result"
import * as Schema from "effect/Schema"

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
