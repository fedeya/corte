import * as Animation from "@corte/core/Animation"
import * as Moment from "@corte/core/Moment"
import { Camera, type Mesh, type Vec3 } from "@corte/core/Space"
import * as Span from "@corte/runtime/Span"
import * as V from "@corte/runtime/Vector"
import * as Schema from "effect/Schema"
import * as Cause from "effect/Cause"
import * as M from "./engine/math.ts"
import { advance, flight, type Contact } from "./engine/flight.ts"
import type { Placement } from "./world.ts"

type Birth = Pick<Animation.Emission, "id" | "born">
type Emitter = Pick<Placement, "position" | "rotation" | "scale"> & { readonly target?: never; readonly up?: never }
type Source = Vec3 | { readonly box: Vec3; readonly surface?: never } | { readonly surface: Mesh; readonly box?: never }
type Start = { readonly position: Vec3; readonly normal?: Vec3 }

/**
 * A birth sampled in the containing group's axes. Position is in scene units
 * and velocity is in units per second. The id and both clocks come from Animation.emit.
 *
 * @also spawn point
 * @category models
 */
export const Particle = Schema.Struct({
  ...Animation.Emission.fields,
  position: Camera.fields.position,
  velocity: Camera.fields.position,
})
export type Particle = typeof Particle.Type

/**
 * Launch particles from a local point, a box centered on the origin (full
 * dimensions) or a mesh's raw triangles, weighted by local area. The velocity
 * callback receives the sampled local position and, for a surface, its unit
 * face normal in winding order. Spread is a cone half-angle in degrees, 0 to 180.
 *
 * Placement transforms the launch position and velocity once, at birth.
 * Translation only moves the origin. Acceleration (units per second squared)
 * and the contact plane are in the containing group's axes. Keep that group
 * fixed for world-space motion. A moving emitter does not impart its own speed.
 *
 * Particles born behind the plane are omitted. At contact, kill removes a
 * particle, stop holds it still, and bounce retains the given fraction (0 to 1)
 * of its normal speed, without friction. All responses keep the original lifetime.
 *
 * @also spawn from surface
 * @category models
 */
export interface ParticleOptions {
  /** The seed every birth's random choices are keyed by: the same seed makes the same spray. */
  readonly seed: number
  /**
   * Where particles start: a local point, a `{ box }` centered on the origin, its full width,
   * height and depth, or a `{ surface }`, a mesh whose triangles they start on, weighted by area.
   */
  readonly from: Source
  /**
   * Where the emitter is at each birth, as a placement: a nozzle on a moving arm,
   * `({ born }) => poseAt(born.age)`. It moves and turns the launch once, at birth; a moving
   * emitter doesn't add its own speed.
   */
  readonly placement?: (birth: Birth) => Emitter
  /**
   * How fast and which way they leave, in units a second: a vector, or a function of the birth and
   * where it starts, with the surface's normal there for a `{ surface }`.
   */
  readonly velocity: Vec3 | ((birth: Birth & Start) => Vec3)
  /** How far a launch strays from `velocity`'s direction: a cone's half-angle in degrees, 0 to 180. */
  readonly spread?: number
  /** What pulls on them, in units a second squared in the group's axes: `[0, -9.81, 0]` for gravity. */
  readonly acceleration?: Vec3
  /**
   * A plane they meet, `{ point, normal }` in the group's axes, and what they do there:
   * `response: "kill"` removes one, `"stop"` holds it still, and `"bounce"` sends it back off the
   * plane keeping `restitution`, from 0 to 1, of its speed across it.
   */
  readonly collision?: Contact
}

const fail = (message: string): never => {
  throw new Cause.IllegalArgumentError("Space.particles: " + message)
}
const vector = (v: Vec3, name: string) => {
  if (v.length !== 3 || !v.every(Number.isFinite)) fail("give " + name + " three finite coordinates")
  return v
}

// Binary search over cumulative triangle areas. Zero-area triangles never
// receive a sample, including when they precede the first positive area.
const surface = ({ positions, triangles }: Mesh, seed: number) => {
  if (positions.length % 3 || triangles.length % 3) fail("give the surface complete vertices and triangles")
  const vertex = (i: number): Vec3 => {
    const at = (triangles[i] ?? -1) * 3
    const x = positions[at],
      y = positions[at + 1],
      z = positions[at + 2]
    if (x === undefined || y === undefined || z === undefined) {
      return fail("surface triangle " + Math.floor(i / 3) + " references a missing vertex")
    }
    return [x, y, z]
  }
  const areas = new Float64Array(triangles.length / 3)
  let total = 0
  for (let i = 0; i < triangles.length; i += 3) {
    const a = vertex(i)
    total += Math.hypot(...V.cross(V.subtract(vertex(i + 1), a), V.subtract(vertex(i + 2), a)))
    areas[i / 3] = total
  }
  if (!(total > 0 && Number.isFinite(total))) fail("give the surface a finite, nonzero area")
  return (id: number): Start => {
    const pick = Animation.random(seed, id, 0) * total
    let low = 0,
      high = areas.length - 1
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if ((areas[mid] ?? 0) <= pick) low = mid + 1
      else high = mid
    }
    const i = low * 3
    const a = vertex(i),
      ab = V.subtract(vertex(i + 1), a),
      ac = V.subtract(vertex(i + 2), a)
    const u = Math.sqrt(Animation.random(seed, id, 1)),
      v = Animation.random(seed, id, 2)
    return { position: advance(advance(a, ab, u * (1 - v)), ac, u * v), normal: V.unit(V.cross(ab, ac)) }
  }
}

const origin = (from: Source, seed: number): ((id: number) => Start) => {
  if ("surface" in from && from.surface) {
    if ("box" in from) fail("choose a box or a surface")
    return surface(from.surface, seed)
  }
  if ("box" in from && from.box) {
    const [x, y, z] = vector(from.box, "box")
    if (Math.min(x, y, z) < 0) fail("give the box nonnegative dimensions")
    return (id) => ({
      position: [
        x * (Animation.random(seed, id, 0) - 0.5),
        y * (Animation.random(seed, id, 1) - 0.5),
        z * (Animation.random(seed, id, 2) - 0.5),
      ],
    })
  }
  const position = vector(from, "from")
  return () => ({ position })
}

const scatter = (v: Vec3, cone: number, seed: number, id: number): Vec3 => {
  if (cone === 0) return v
  const length = Math.hypot(...v)
  if (length === 0) return v
  const [x, y, z] = M.facing(v, [0, 1, 0])
  const cos = 1 - cone * Animation.random(seed, id, 3)
  const sin = Math.sqrt(1 - cos * cos)
  const phi = 2 * Math.PI * Animation.random(seed, id, 4)
  const lateral = advance([0, 0, 0], x, length * sin * Math.cos(phi))
  return advance(advance(lateral, y, length * sin * Math.sin(phi)), z, length * cos)
}

const plane = (contact: Contact): Contact => {
  vector(contact.point, "collision.point")
  const normal = V.unit(vector(contact.normal, "collision.normal"))
  if (Math.hypot(...normal) === 0) fail("give collision.normal a direction")
  if (contact.response === "bounce") {
    if (!(contact.restitution >= 0 && contact.restitution <= 1)) fail("give bounce a restitution between 0 and 1")
  } else {
    if (contact.response !== "stop" && contact.response !== "kill") {
      fail("choose kill, stop or bounce for collision.response")
    }
    if (contact.restitution !== undefined) fail("only bounce takes restitution")
  }
  return { ...contact, normal }
}

const emit = ({
  seed,
  from,
  placement,
  velocity,
  spread = 0,
  acceleration = [0, 0, 0],
  collision,
}: ParticleOptions) => {
  if (!Number.isFinite(seed)) fail("give a finite seed")
  if (!(spread >= 0 && spread <= 180)) fail("give spread a half-angle between 0 and 180 degrees")
  const cone = 1 - Math.cos((spread * Math.PI) / 180)
  const start = origin(from, seed)
  const contact = collision && plane(collision)
  vector(acceleration, "acceleration")
  if (typeof velocity !== "function") vector(velocity, "velocity")
  return (births: ReadonlyArray<Animation.Emission>): ReadonlyArray<Particle> => {
    const out: Array<Particle> = []
    for (const emission of births) {
      const { id, born, life } = emission
      const local = start(id)
      const launch = typeof velocity === "function" ? vector(velocity({ id, born, ...local }), "velocity") : velocity
      const direction = scatter(launch, cone, seed, id)
      const pose = placement?.({ id, born })
      if (pose && (pose.target !== undefined || pose.up !== undefined)) {
        fail("use a local rotation for placement instead of target or up")
      }
      const matrix = pose && M.affine(pose)
      const p = matrix ? M.point(matrix, local.position) : local.position
      const v = matrix ? M.direction(matrix, direction) : direction
      const state = flight(p, v, acceleration, life.age, contact)
      if (state) {
        out.push({
          id,
          born,
          life,
          position: vector(state.position, "position"),
          velocity: vector(state.velocity, "velocity"),
        })
      }
    }
    return out
  }
}

/**
 * Sample independent flights at the age of each live birth. Keep the callback
 * pure and key any extra variation by id. A seek never steps through earlier
 * frames. The curried form builds a mesh's sampling table once for reuse.
 * Invalid dimensions, nonfinite inputs or an empty surface raise Cause.IllegalArgumentError.
 *
 * ```ts
 * import { Animation, Space, Video } from "corte-video"
 *
 * const h = Space.tags
 * const spray = Space.particles({
 *   seed: 41, from: [0, 0, 0], velocity: [0, 4, -2], spread: 24,
 *   placement: ({ born }) => ({ position: [born.age, 0, 0] }),
 *   acceleration: [0, -9.81, 0],
 *   collision: { point: [0, 0, 0], normal: [0, 1, 0], response: "kill" },
 * })
 * export const drops = (now: Video.Now) => {
 *   const live = Animation.emit(now, { during: {}, perSecond: 800, lifetime: "1 second" })
 *   return h.instances.placements(spray(live).map(Space.streak("8 millis")))
 *     .children(h.sprite.geometry({ shape: "circle", diameter: 0.02 }))
 * }
 * ```
 *
 * @also emitter, ballistic
 * @category motion
 */
export function particles(
  options: ParticleOptions,
): (births: ReadonlyArray<Animation.Emission>) => ReadonlyArray<Particle>
export function particles(births: ReadonlyArray<Animation.Emission>, options: ParticleOptions): ReadonlyArray<Particle>
export function particles(first: ParticleOptions | ReadonlyArray<Animation.Emission>, options?: ParticleOptions) {
  return "from" in first ? emit(first) : emit(options ?? fail("give launch options"))(first)
}

type Moving = Pick<Particle, "position" | "velocity">
type Streak = { readonly position: Vec3; readonly spriteTravel: Vec3 }

/**
 * Place a sprite at a particle's position. Extend its width by the projected
 * travel at its instantaneous velocity over `exposure`. Each camera sees its
 * own direction and length. A head-on view keeps the original sprite size.
 * Stretch is centered and linear. Use shutter samples for curved motion,
 * contacts during the exposure or a moving camera.
 * Use the same particles with ordinary position rows to draw meshes instead.
 * `corte frame --json` gives the width each view adds to the sprites under `shapes[].travel`.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * // A spark moving fast to the right, drawn as a streak of 8 milliseconds' travel.
 * const spark = Space.streak({ position: [0, 1, 0], velocity: [6, 0, 0] }, "8 millis")
 * export const drawn = Space.tags.instances
 *   .placements([spark])
 *   .children(Space.tags.sprite.geometry({ shape: "circle", diameter: 0.02 }))
 * ```
 *
 * @also speed lines, stretched billboard
 * @category motion
 */
export function streak(exposure: Moment.Span): (particle: Moving) => Streak
export function streak(particle: Moving, exposure: Moment.Span): Streak
export function streak(first: Moment.Span | Moving, exposure?: Moment.Span) {
  const direct = typeof first === "object" && "velocity" in first
  const time = direct ? exposure : first
  if (time === undefined) throw new Cause.IllegalArgumentError("Space.streak: give an exposure")
  const seconds = Span.read(time, "Space.streak") / Moment.flicksPerSecond
  if (seconds < 0) throw new Cause.IllegalArgumentError("Space.streak: give a nonnegative exposure")
  const row = ({ position, velocity }: Moving): Streak => ({
    position,
    spriteTravel: advance([0, 0, 0], velocity, seconds),
  })
  return direct ? row(first) : row
}
