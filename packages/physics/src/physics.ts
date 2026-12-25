import * as Animation from "@corte/core/Animation"
import * as Moment from "@corte/core/Moment"
import type { Mesh, Vec3 } from "@corte/core/Space"
import * as Video from "@corte/core/Video"
import * as Rigid from "@corte/space/internal/rigid"
import type { Content, Placement } from "@corte/space/Space"
import * as Span from "@corte/runtime/Span"
import { basisOf, cross, dot, subtract, turnsOf } from "@corte/runtime/Vector"
import type Rapier from "@dimforge/rapier3d-deterministic-compat"
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

// Rigid bodies stepped by the deterministic build of Rapier and
// kept as Animation.simulate keeps any simulation: a record of every body's place and turn at every
// step. A frame reads the two steps either side of its moment, so it depends only on the world it
// was given and the moment, never on the frame drawn before it.

type Rapier = typeof Rapier

/**
 * A solid a body can be: a `box` as `Space.box` makes one, `width` across x, `height` up y and
 * `depth` along z; a `sphere` and a `cylinder` up y as `Space.sphere` and `Space.cylinder` make
 * them, so the same numbers size what's drawn and what collides; or the convex `hull` of a mesh's
 * points, for any other solid. Every one is centered on the body's origin, as Space's meshes are.
 *
 * @also collider, collision shape, hitbox
 * @category shapes
 */
export type Solid = Rigid.Solid

/**
 * A mesh's own triangles, hollow, for what doesn't move on its own: ground with hills in it, a bowl,
 * a ramp. A body that falls takes a `Solid`.
 *
 * @also mesh collider, terrain collision, static trimesh
 * @category shapes
 */
export interface Surface {
  readonly kind: "surface"
  readonly mesh: Mesh
}

/**
 * How a body meets another: `friction`, 0 for ice and about 1 for rubber (0.5 by default), and
 * `bounce`, the share of its speed it keeps off a hit, from 0 (by default) to 1. Where two meet,
 * their frictions and bounces are averaged.
 *
 * @also bounciness, physics material
 * @category bodies
 */
export interface Finish {
  readonly friction?: number
  readonly bounce?: number
}

/**
 * Where a body starts in the world, as a thing is placed: `position`, and `rotation` in degrees
 * round x, then y, then z.
 *
 * @category bodies
 */
export type Start = Pick<Placement, "position" | "rotation">

/**
 * A change to a body's motion `at` a moment of the film, such as a mark the timeline returned, or a
 * span of time into the simulation. A frame here is one simulation step at the world's `rate`.
 * `velocity` adds units a second, and `spin` degrees a second round x, y and z, whatever the body weighs.
 *
 * @also impulse
 * @category bodies
 */
export interface Push {
  readonly at: Video.Edge
  readonly velocity?: Vec3
  readonly spin?: Vec3
}

/**
 * A body that gravity pulls and others push: it falls, tumbles, hits and comes to rest. It starts
 * at `position` and `rotation`, moving at `velocity` (units a second) and turning at `spin`
 * (degrees a second round x, y and z). `density` is its weight for its size, 1 by default: a body
 * twice as dense pushes twice as hard. `drag` slows it on its own, as air and a rough floor would:
 * 0 by default, and at 1 a body left alone keeps about a third of its speed after a second, the
 * way a ball that would roll forever comes to a stop. `pushes` change its motion later on.
 *
 * @also falling object
 * @category bodies
 */
export interface Dynamic extends Start, Finish {
  readonly kind: "dynamic"
  readonly shape: Rigid.Colliders<Solid>
  readonly velocity?: Vec3
  readonly spin?: Vec3
  readonly density?: number
  readonly drag?: number
  readonly pushes?: ReadonlyArray<Push>
}

/**
 * A body that never moves: a floor, a wall, a shelf. Others hit it and rest on it.
 *
 * @also static collider, passive body
 * @category bodies
 */
export interface Fixed extends Start, Finish {
  readonly kind: "fixed"
  readonly shape: Rigid.Colliders<Solid | Surface>
}

/**
 * A body the film moves, however hard what it hits pushes back: a paddle, a hand, a door. Its
 * `placement` says where it is at each step, from the simulation's moment as a view reads its own:
 * `now.age` seconds since the simulation started and `now.at` the moment of the film, so windows
 * and marks work as in a view (`Animation.progress(now, { start: hit, length: "0.3 seconds" })`).
 *
 * @also animated collider, driven body
 * @category bodies
 */
export interface Kinematic extends Finish {
  readonly kind: "kinematic"
  readonly shape: Rigid.Colliders<Solid | Surface>
  readonly placement: (now: Video.Now) => Start
}

/**
 * A body of a world: one that falls, one fixed in place, or one the film moves.
 *
 * @also physics object
 * @category bodies
 */
export type Body = Dynamic | Fixed | Kinematic

/**
 * The bodies of a world by name: a body, or a list of them, such as a stack of crates.
 *
 * @category bodies
 */
export type Bodies = { readonly [name: string]: Body | ReadonlyArray<Body> }

type Kind = Rigid.Hold["kind"]

/**
 * A joint of a world of `bodies`: it holds `body` to `to`, or to the world when `to` is left out,
 * at `anchor`, a point of the body's own (its origin when left out), and lets it move as its
 * `kind` says. A `"hinge"` turns it round `axis` and a `"slide"` runs it along `axis`, `axis` in
 * the body's own axes; a `"ball"` lets it turn any way round the anchor, and a `"weld"` holds it
 * as it's placed. Place the bodies at rest, joined: the other body's side is where the anchor is
 * then. A hinge starts `angle` degrees from there and a slide `travel` units along it (0 when left
 * out), and either may have two stops, `min` and `max`, counted from the rest too: from -180 to
 * 180 degrees for a hinge. The start is between them. Without stops it turns or runs freely. The
 * two bodies a joint holds don't collide with each other.
 *
 * @also constraint, pendulum, ragdoll
 * @category joints
 */
export type Joint<B extends Bodies> = Rigid.Joint<Part<B>> & { readonly body: Part<B> }

/**
 * What `Physics.simulate` steps: `bodies` by name and the `joints` between them, for `length` from
 * where it starts, `rate` steps a second (120 by default) and `gravity` in units a second squared
 * (`[0, -9.81, 0]` by default, a unit being a meter). Nothing in it is random: scatter starting
 * places with `Animation.random`.
 *
 * @category models
 */
export interface World<B extends Bodies> {
  readonly bodies: B
  readonly joints?: { readonly [name: string]: Joint<B> }
  readonly scene?: never
  readonly length: Moment.Span
  readonly rate?: number
  readonly gravity?: Vec3
}

/**
 * Where a body is at a moment: its `position` and its `rotation`, in degrees round x, then y, then
 * z, as `Space` places a thing. Pass it to `.placement` of what draws the body.
 *
 * @category models
 */
export type Pose = Required<Pick<Placement, "position" | "rotation">>

type PoseOf<T> = T extends ReadonlyArray<Body> ? ReadonlyArray<Pose> : Pose
type Named<K extends string, T> =
  T extends ReadonlyArray<Body>
    ? { readonly body: K; readonly index: number }
    : { readonly body: K; readonly index?: undefined }

/**
 * Every body's pose at a moment, by name as the world gave them: a list where it gave a list.
 *
 * @category models
 */
export type Poses<B extends Bodies> = {
  readonly [K in keyof B]: PoseOf<B[K]>
}

/**
 * A body by its name in the world, with its `index` when the name is a list.
 *
 * @category models
 */
export type Part<B extends Bodies> = {
  readonly [K in keyof B & string]: Named<K, B[K]>
}[keyof B & string]

/**
 * Two bodies starting to touch: `at` the moment of the film, the two `between` them, and the
 * `speed` at the fastest contact point along its normal, in units a second, including rotation.
 * If the solver reports no point, the estimate uses relative linear velocity. Bodies at rest on each other
 * touch again and again at speeds near 0: keep the hits fast enough to hear.
 *
 * @also collision event
 * @category models
 */
export interface Contact<B extends Bodies> {
  readonly at: Moment.Moment
  readonly between: readonly [Part<B>, Part<B>]
  readonly speed: number
}

/**
 * A hinge or a slide reaching one of its stops: `at` the moment of the film, the `end` it reached,
 * `"min"` or `"max"`, and the `speed` it came in at, in degrees a second for a hinge and units a
 * second for a slide: a lid that slams open, a drawer that hits its end. One that rests on a stop
 * reaches it once, until it leaves it again.
 *
 * @category joints
 */
export interface Stop {
  readonly at: Moment.Moment
  readonly end: "min" | "max"
  readonly speed: number
}

/**
 * A world, simulated: every body's pose at every step, read with `Physics.at`. It starts at `start`,
 * the moment of the film the timeline ran it at, and ends at `end`. `contacts` lists where bodies
 * started to touch, in order, and `settled` the moment every body that falls came to rest for good,
 * if it did before the end. `Physics.joint` reads a joint and when it reached its stops.
 *
 * @category models
 */
export interface Simulation<B extends Bodies> {
  readonly [saved]: Kept
  readonly start: Moment.Moment
  readonly end: Moment.Moment
  readonly bodies: B
  readonly contacts: ReadonlyArray<Contact<B>>
  readonly settled: Option.Option<Moment.Moment>
}

// What Physics.at reads of a simulation: its steps and where each body is in them.
interface Slot {
  readonly name: string
  readonly first: number
  readonly count: number | undefined
}
// What Physics.joint reads: the joint's two frames, each in its body's own coordinates (the world's
// for `undefined`), and how many simulation units one of its own is.
interface Frame {
  readonly anchor: Vec3
  readonly turn: Quaternion
}
interface Hinged {
  readonly name: string
  readonly kind: Kind
  readonly holder: number
  readonly to: number | undefined
  readonly own: Frame
  readonly other: Frame
  readonly scale: number
  readonly stops: ReadonlyArray<Stop>
}
interface Kept {
  readonly steps: Animation.Simulation
  readonly slots: ReadonlyArray<Slot>
  readonly joints: ReadonlyArray<Hinged>
}
const saved = Symbol("corte/Physics/recording")
const sampleScene = Symbol("corte/Physics/scene")
type NamedBodies = Readonly<Record<string, Body>>

/**
 * A tree of Space parts with `h.rigidBody` elements, and its simulation clock. Use either
 * `scene` or the data-only `bodies`. A scene keeps its visual requirements through playback.
 *
 * @category models
 */
export interface Scene<R = never, C extends boolean = boolean> extends Omit<
  World<Bodies>,
  "bodies" | "joints" | "scene"
> {
  readonly scene: Content<R, C>
  readonly bodies?: never
  readonly joints?: never
}

/**
 * A recorded scene. `Physics.at(scene, time)` draws it. The same contacts and rest time
 * drive the timeline, and `Physics.follow` reads one body's motion in world coordinates.
 *
 * @category models
 */
export interface SceneSimulation<R = never, C extends boolean = boolean> extends Omit<
  Simulation<NamedBodies>,
  "bodies"
> {
  readonly [sampleScene]: (poses: Poses<NamedBodies>) => Content<R, C>
}

/**
 * A shape Rapier can't make into a solid: a hull of fewer than four points that aren't flat, or a
 * surface with no triangles.
 *
 * @category errors
 */
export class ShapeError extends Schema.TaggedError<ShapeError>("corte/Physics/ShapeError")("ShapeError", {
  body: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `Physics.simulate couldn't make the shape of ${this.body}: ${this.reason}`
  }
}

/**
 * A body's place or turn stopped being a number: something pushed it too hard for the step. `at`
 * is the moment of the film it happened.
 *
 * @category errors
 */
export class UnstableError extends Schema.TaggedError<UnstableError>("corte/Physics/UnstableError")("UnstableError", {
  body: Schema.String,
  at: Moment.Moment,
}) {
  override get message(): string {
    return `Physics.simulate: ${this.body} blew up at ${Moment.toSeconds(this.at)} s. Raise the rate, or push it less hard`
  }
}

/**
 * A joint that can't hold what it was given: a body it names that the world doesn't have, a body
 * joined to itself, an axis with no length, or stops out of order, past a half turn, or that leave
 * out where it starts.
 *
 * @category errors
 */
export class JointError extends Schema.TaggedError<JointError>("corte/Physics/JointError")("JointError", {
  joint: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `Physics.simulate couldn't make the joint ${this.joint}: ${this.reason}`
  }
}

const mistake = (message: string): never => {
  throw new Cause.IllegalArgumentError(`Physics.simulate: ${message}`)
}

const after = (start: Moment.Moment, seconds: number) =>
  Moment.fromFlicksUnsafe(start.flicks + Math.round(seconds * Moment.flicksPerSecond))

const pushTime = (at: Video.Edge, start: Moment.Moment, rate: number, name: string) => {
  if (Moment.isMoment(at)) return (at.flicks - start.flicks) / Moment.flicksPerSecond
  const frames = Span.frames(at)
  return frames === undefined ? Span.read(at, `${name}'s push`) / Moment.flicksPerSecond : frames / rate
}

const named = (part: Part<Bodies>) => (part.index === undefined ? part.body : `${part.body}[${part.index}]`)

const finite = (v: Vec3 | undefined, what: string): Vec3 | undefined => {
  if (v === undefined) return undefined
  if (v.length !== 3 || !v.every(Number.isFinite)) mistake(`give ${what} three finite numbers`)
  return v
}

const positive = (value: number | undefined, fallback: number, what: string) => {
  const read = value ?? fallback
  if (!(Number.isFinite(read) && read > 0)) mistake(`give ${what} a number above 0, not ${read}`)
  return read
}

const share = (value: number | undefined, fallback: number, what: string, max = Infinity) => {
  const read = value ?? fallback
  if (!(Number.isFinite(read) && read >= 0 && read <= max)) {
    mistake(`give ${what} a number from 0${max === Infinity ? "" : ` to ${max}`}, not ${read}`)
  }
  return read
}

const radians = Math.PI / 180

/** The quaternion `[x, y, z, w]` of Space's turn Rz · Ry · Rx, from degrees. */
const quaternionOf = (rotation: Vec3 | undefined) => {
  const [rx, ry, rz] = finite(rotation, "a rotation") ?? [0, 0, 0]
  const [x, y, z] = [(rx * radians) / 2, (ry * radians) / 2, (rz * radians) / 2]
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)]
  return {
    x: sx * cy * cz - cx * sy * sz,
    y: cx * sy * cz + sx * cy * sz,
    z: cx * cy * sz - sx * sy * cz,
    w: cx * cy * cz + sx * sy * sz,
  }
}

// Turns as unit quaternions, for the frames joints are held in.
interface Quaternion {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly w: number
}
const still: Quaternion = { x: 0, y: 0, z: 0, w: 1 }
const times = (a: Quaternion, b: Quaternion): Quaternion => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
})
const undo = ({ x, y, z, w }: Quaternion): Quaternion => ({ x: -x, y: -y, z: -z, w })
const rotate = (q: Quaternion, [x, y, z]: Vec3): Vec3 => {
  const turned = times(times(q, { x, y, z, w: 0 }), undo(q))
  return [turned.x, turned.y, turned.z]
}
// The least turn that carries +x onto `axis`, one long: a joint's line is its frame's x.
const alongX = ([x, y, z]: Vec3): Quaternion => {
  if (x < -1 + 1e-12) return { x: 0, y: 1, z: 0, w: 0 }
  const size = Math.hypot(1 + x, -z, y)
  return { x: 0, y: -z / size, z: y / size, w: (1 + x) / size }
}
// Where a frame of a body's own is in the world, from the body's place and turn.
const placedFrame = (position: Vec3, turn: Quaternion, frame: Frame) => {
  const [x, y, z] = rotate(turn, frame.anchor)
  return { at: [position[0] + x, position[1] + y, position[2] + z] as Vec3, turn: times(turn, frame.turn) }
}
// How far a joint's own frame has moved from its other one, which it started on: the turn round its
// line, in radians from -π to π, the run along it, and how far the anchors are apart where the
// joint doesn't let them part.
const measure = (
  kind: Kind,
  other: { readonly at: Vec3; readonly turn: Quaternion },
  own: { readonly at: Vec3; readonly turn: Quaternion },
) => {
  const back = undo(other.turn)
  const relative = times(back, own.turn)
  const side = relative.w < 0 ? -1 : 1
  const [dx, dy, dz] = rotate(back, subtract(own.at, other.at))
  return {
    angle: 2 * Math.atan2(side * relative.x, side * relative.w),
    travel: dx,
    gap: kind === "slide" ? Math.hypot(dy, dz) : Math.hypot(dx, dy, dz),
  }
}

// Whether points hold some volume: four of them not in one plane. Rapier would make a flat hull of
// a flat mesh, which nothing rests on the right way.
const solid = (points: Float32Array) => {
  const count = Math.floor(points.length / 3)
  const at = (i: number): Vec3 => [points[i * 3] ?? 0, points[i * 3 + 1] ?? 0, points[i * 3 + 2] ?? 0]
  if (count < 4) return false
  const origin = at(0)
  const [far, size] = Array.from({ length: count }, (_, i) => i).reduce<[number, number]>(
    (best, i) => {
      const d = Math.hypot(...subtract(at(i), origin))
      return d > best[1] ? [i, d] : best
    },
    [0, 0],
  )
  if (size === 0) return false
  const line = subtract(at(far), origin)
  const [wide, area] = Array.from({ length: count }, (_, i) => i).reduce<[number, number]>(
    (best, i) => {
      const a = Math.hypot(...cross(line, subtract(at(i), origin)))
      return a > best[1] ? [i, a] : best
    },
    [0, 0],
  )
  if (area <= 1e-9 * size * size) return false
  const normal = cross(line, subtract(at(wide), origin))
  const tolerance = 1e-6 * area * size
  return Array.from({ length: count }, (_, i) => i).some(
    (i) => Math.abs(dot(normal, subtract(at(i), origin))) > tolerance,
  )
}

const collider = (R: Rapier, shape: Solid | Surface, name: string) => {
  switch (shape.kind) {
    case "box": {
      const width = positive(shape.width, 1, `${name}'s width`)
      const height = positive(shape.height, 1, `${name}'s height`)
      const depth = positive(shape.depth, 1, `${name}'s depth`)
      return Effect.succeed(R.ColliderDesc.cuboid(width / 2, height / 2, depth / 2))
    }
    case "sphere":
      return Effect.succeed(R.ColliderDesc.ball(positive(shape.radius, 0.5, `${name}'s radius`)))
    case "cylinder": {
      const height = positive(shape.height, 1, `${name}'s height`)
      return Effect.succeed(R.ColliderDesc.cylinder(height / 2, positive(shape.radius, 0.5, `${name}'s radius`)))
    }
    case "hull": {
      const made = solid(shape.mesh.positions)
        ? R.ColliderDesc.convexHull(new Float32Array(shape.mesh.positions))
        : null
      return made === null
        ? Effect.fail(new ShapeError({ body: name, reason: "its mesh's points lie in one plane, with nothing inside" }))
        : Effect.succeed(made)
    }
    case "surface":
      return shape.mesh.triangles.length < 3
        ? Effect.fail(new ShapeError({ body: name, reason: "its mesh has no triangles" }))
        : Effect.succeed(
            R.ColliderDesc.trimesh(new Float32Array(shape.mesh.positions), new Uint32Array(shape.mesh.triangles)),
          )
  }
}

type Entry<B extends Bodies = Bodies> = { readonly part: Part<B>; readonly body: Body }

const isList = (value: Body | ReadonlyArray<Body>): value is ReadonlyArray<Body> => Array.isArray(value)

// Name every slot before flattening it. A single body occupies one record, a list zero or more.
interface Layout<B extends Bodies> {
  readonly entries: ReadonlyArray<Entry<B>>
  readonly slots: ReadonlyArray<Slot>
}
function layoutOf<B extends Bodies>(bodies: B): Layout<B>
function layoutOf(bodies: Bodies): Layout<Bodies> {
  const entries: Array<Entry> = []
  const slots = Object.entries(bodies).map(([name, value]) => {
    const first = entries.length
    if (!isList(value)) {
      entries.push({ part: { body: name }, body: value })
      return { name, first, count: undefined }
    }
    for (const [index, body] of value.entries()) entries.push({ part: { body: name, index }, body })
    return { name, first, count: value.length }
  })
  return { entries, slots }
}

// The velocity of a point on a rigid body is v + ω × (point − center of mass).
interface Motion {
  readonly linear: Rapier.Vector
  readonly angular: Rapier.Vector
  readonly center: Rapier.Vector
}
const vector = ({ x, y, z }: Rapier.Vector): Vec3 => [x, y, z]
const velocityAt = (motion: Motion, point: Vec3): Vec3 => {
  const { x, y, z } = motion.linear
  const spin = cross(vector(motion.angular), subtract(point, vector(motion.center)))
  return [x + spin[0], y + spin[1], z + spin[2]]
}

// A body counts as still under these: a hundredth of a unit a second, half a degree a second.
const stillSpeed = 0.01
const stillTurn = 0.5 * radians

const settledOf = <B extends Bodies>(
  records: Float32Array,
  steps: number,
  rate: number,
  entries: ReadonlyArray<Entry<B>>,
) => {
  const values = entries.length * 7
  let still = steps
  for (let step = steps; step > 0; step--) {
    const moving = entries.some(({ body }, index) => {
      if (body.kind !== "dynamic") return false
      const a = (step - 1) * values + index * 7
      const b = step * values + index * 7
      const run = Math.hypot(
        (records[b] ?? 0) - (records[a] ?? 0),
        (records[b + 1] ?? 0) - (records[a + 1] ?? 0),
        (records[b + 2] ?? 0) - (records[a + 2] ?? 0),
      )
      // Quaternions written the same side as the last: the chord between them is 2 sin(turn / 4),
      // which, unlike the angle from their dot product, stays exact for the smallest turns.
      const chord = Math.hypot(
        (records[b + 3] ?? 0) - (records[a + 3] ?? 0),
        (records[b + 4] ?? 0) - (records[a + 4] ?? 0),
        (records[b + 5] ?? 0) - (records[a + 5] ?? 0),
        (records[b + 6] ?? 0) - (records[a + 6] ?? 0),
      )
      const turn = 4 * Math.asin(Math.min(1, chord / 2))
      return run * rate > stillSpeed || turn * rate > stillTurn
    })
    if (moving) break
    still = step - 1
  }
  return still === steps && steps > 0 && entries.some(({ body }) => body.kind === "dynamic")
    ? Option.none<number>()
    : Option.some(still / rate)
}

const xyz = ([x, y, z]: Vec3) => ({ x, y, z })

// A joint checked and found in the world: its bodies by their place in it, its anchor and line in
// the holder's own coordinates, its stops and start in radians or units, and the bodies its start
// carries along with the holder.
interface Link {
  readonly name: string
  readonly kind: Kind
  readonly holder: number
  readonly to: number | undefined
  readonly anchor: Vec3
  readonly axis: Vec3 | undefined
  readonly stops: { readonly min: number; readonly max: number } | undefined
  readonly start: number
  readonly carried: ReadonlyArray<number>
}
const kinds: ReadonlyArray<string> = ["hinge", "slide", "ball", "weld"]

// The bodies a joint's start moves: the holder and every body joined to it some other way, which
// must all be free to move, and must not lead back to what the joint holds it to.
const carriedBy = (
  index: number,
  links: ReadonlyArray<{ readonly holder: number; readonly to: number | undefined }>,
  movable: (body: number) => boolean,
) => {
  const own = links[index]
  if (own === undefined) return { carried: [] }
  const seen = new Set([own.holder])
  const queue = [own.holder]
  for (let body = queue.shift(); body !== undefined; body = queue.shift()) {
    if (!movable(body)) return { blocked: body }
    for (const [other, link] of links.entries()) {
      if (other === index || (link.holder !== body && link.to !== body)) continue
      // Held to the world, or back to what this joint holds it to: moving it would pull a joint apart.
      const next = link.holder === body ? link.to : link.holder
      if (next === undefined || next === own.to) return { loop: true }
      if (!seen.has(next)) {
        seen.add(next)
        queue.push(next)
      }
    }
  }
  return { carried: [...seen].sort((a, b) => a - b) }
}

type Joints<B extends Bodies> = NonNullable<World<B>["joints"]>

const linksOf = <B extends Bodies>(joints: Joints<B>, { entries, slots }: Layout<B>) =>
  Effect.gen(function* () {
    // A displayed name such as "chain[0]" may also be a standalone body.
    const places = new Map(slots.map((slot) => [slot.name, slot]))
    const find = ({ body, index }: Part<B>) => {
      const slot = places.get(body)
      if (slot === undefined) return undefined
      if (index === undefined) return slot.count === undefined ? slot.first : undefined
      return slot.count !== undefined && Number.isInteger(index) && index >= 0 && index < slot.count
        ? slot.first + index
        : undefined
    }
    const links: Array<Link> = []
    for (const [name, joint] of Object.entries(joints)) {
      const refuse = (reason: string) => Effect.fail(new JointError({ joint: name, reason }))
      const available = () => entries.map(({ part }) => named(part)).join(", ")
      if (!kinds.includes(joint.kind)) {
        return yield* refuse(`its kind is "${joint.kind}": give "hinge", "slide", "ball" or "weld"`)
      }
      const holder = find(joint.body)
      if (holder === undefined) {
        return yield* refuse(`the world has no body ${named(joint.body)} to hold it: choose ${available()}`)
      }
      const to = joint.to === undefined ? undefined : find(joint.to)
      if (joint.to !== undefined && to === undefined) {
        return yield* refuse(
          `it holds ${named(joint.body)} to ${named(joint.to)}, which the world doesn't have: choose ${available()}, or leave \`to\` out to hold it to the world`,
        )
      }
      if (to === holder) {
        return yield* refuse(
          `it holds ${named(joint.body)} to itself: give \`to\` another body, or leave it out to hold it to the world`,
        )
      }
      const anchor = joint.anchor ?? [0, 0, 0]
      if (anchor.length !== 3 || !anchor.every(Number.isFinite)) {
        return yield* refuse(`give its anchor three finite numbers, a point of ${named(joint.body)}'s own`)
      }
      let axis: Vec3 | undefined
      let stops: Link["stops"]
      let start = 0
      if (joint.kind === "hinge" || joint.kind === "slide") {
        const given = joint.kind === "hinge" ? joint.angle : joint.travel
        const word = joint.kind === "hinge" ? "angle" : "travel"
        if (given !== undefined && !Number.isFinite(given)) {
          return yield* refuse(`give its ${word} a finite number, not ${given}`)
        }
        start = given ?? 0
        const moves = joint.kind === "hinge" ? "turns round" : "runs along"
        const size = joint.axis.length === 3 && joint.axis.every(Number.isFinite) ? Math.hypot(...joint.axis) : 0
        if (!(size > 0)) {
          return yield* refuse(
            `its axis has no length: give the direction it ${moves}, in ${named(joint.body)}'s own axes, as [0, 0, 1]`,
          )
        }
        axis = [joint.axis[0] / size, joint.axis[1] / size, joint.axis[2] / size]
        if (joint.min !== undefined || joint.max !== undefined) {
          const { min, max } = joint
          const unit = joint.kind === "hinge" ? "degrees" : "units"
          if (!(Number.isFinite(min) && Number.isFinite(max))) {
            return yield* refuse(
              `give both its stops, min and max, as finite ${unit}, or neither to let it move freely`,
            )
          }
          if (min > max) {
            return yield* refuse(`its min (${min}) is above its max (${max}): give the stops in order, the least first`)
          }
          if (joint.kind === "hinge" && (min < -180 || max > 180)) {
            return yield* refuse(
              `its stops [${min}, ${max}] go past a half turn: a hinge turns from -180 to 180 degrees from where the body is placed`,
            )
          }
          if (start < min || start > max) {
            return yield* refuse(
              `it starts at ${word} ${start}, outside its stops [${min}, ${max}]: give ${word === "angle" ? "an angle" : "a travel"} between them, counted from where the body is placed`,
            )
          }
          stops = joint.kind === "hinge" ? { min: min * radians, max: max * radians } : { min, max }
        } else if (joint.kind === "hinge" && (start < -180 || start > 180)) {
          return yield* refuse(`its angle ${start} goes past a half turn: give one from -180 to 180 degrees`)
        }
        if (joint.kind === "hinge") start *= radians
      }
      links.push({ name, kind: joint.kind, holder, to, anchor, axis, stops, start, carried: [] })
    }
    // A start opens the joint by moving the holder and what hangs from it, never what the film places.
    const opened: Array<Link> = []
    for (const [index, link] of links.entries()) {
      if (link.start === 0) {
        opened.push(link)
        continue
      }
      const found = carriedBy(index, links, (body) => entries[body]?.body.kind === "dynamic")
      const word = link.kind === "hinge" ? "angle" : "travel"
      if ("loop" in found) {
        return yield* new JointError({
          joint: link.name,
          reason: `its ${word} would pull apart a loop of joints back to what it's held to: place the bodies where they start, and give no ${word}`,
        })
      }
      if ("blocked" in found) {
        const body = named(entries[found.blocked]?.part ?? { body: "?" })
        return yield* new JointError({
          joint: link.name,
          reason: `its ${word} would move ${body}, which doesn't fall but is placed: place the bodies where they start, and give no ${word}`,
        })
      }
      opened.push({ ...link, carried: found.carried })
    }
    return opened
  })

const run = <B extends Bodies>(
  R: Rapier,
  world: World<B>,
): Effect.Effect<Simulation<B>, ShapeError | UnstableError | JointError> =>
  Effect.gen(function* () {
    const rate = world.rate ?? 120
    const length = Span.read(world.length, "Physics.simulate length") / Moment.flicksPerSecond
    const gravity = finite(world.gravity, "gravity") ?? [0, -9.81, 0]
    const layout = layoutOf(world.bodies)
    const { entries, slots } = layout
    if (entries.length === 0) mistake("give the world at least one body")
    const links = yield* linksOf(world.joints ?? {}, layout)
    const joints: Array<Hinged> = []
    const stops: Array<{ readonly at: number; readonly joint: string; readonly end: "min" | "max"; speed: number }> = []
    const contacts: Array<{ readonly at: number; readonly between: readonly [Part<B>, Part<B>]; speed: number }> = []
    let began = Moment.zero
    // The simulation's own clock, as a view's: seconds since it began, at its rate of steps.
    const nowAt = (seconds: number) =>
      Video.makeNow({ age: seconds, fps: rate, length: world.length, at: after(began, seconds) })
    const simulation = yield* Animation.simulate({
      rate,
      length: world.length,
      values: entries.length * 7,
      start: (moment) =>
        Effect.gen(function* () {
          began = moment
          const space = yield* Effect.acquireRelease(
            Effect.sync(() => new R.World({ x: gravity[0], y: gravity[1], z: gravity[2] })),
            (made) => Effect.sync(() => made.free()),
          )
          const events = yield* Effect.acquireRelease(
            Effect.sync(() => new R.EventQueue(true)),
            (made) => Effect.sync(() => made.free()),
          )
          space.timestep = 1 / rate
          const owners = new Map<number, number>()
          const placed = yield* Effect.forEach(entries, ({ part, body }, index) =>
            Effect.gen(function* () {
              const name = named(part)
              const start = body.kind === "kinematic" ? body.placement(nowAt(0)) : body
              const position = finite(start.position, `${name}'s position`) ?? [0, 0, 0]
              const turn = quaternionOf(start.rotation)
              const made =
                body.kind === "dynamic"
                  ? R.RigidBodyDesc.dynamic().setCcdEnabled(true)
                  : body.kind === "fixed"
                    ? R.RigidBodyDesc.fixed()
                    : R.RigidBodyDesc.kinematicPositionBased()
              made.setTranslation(position[0], position[1], position[2]).setRotation(turn)
              if (body.kind === "dynamic") {
                const [vx, vy, vz] = finite(body.velocity, `${name}'s velocity`) ?? [0, 0, 0]
                const [sx, sy, sz] = finite(body.spin, `${name}'s spin`) ?? [0, 0, 0]
                const drag = share(body.drag, 0, `${name}'s drag`)
                made
                  .setLinvel(vx, vy, vz)
                  .setAngvel({ x: sx * radians, y: sy * radians, z: sz * radians })
                  .setLinearDamping(drag)
                  .setAngularDamping(drag)
              }
              const rigid = space.createRigidBody(made)
              const shapes = "kind" in body.shape ? [body.shape] : body.shape
              for (const partShape of shapes) {
                const shape = yield* collider(R, partShape, name)
                const [x, y, z] = finite(partShape.position, `${name}'s collider position`) ?? [0, 0, 0]
                shape
                  .setTranslation(x, y, z)
                  .setRotation(quaternionOf(partShape.rotation))
                  .setFriction(share(body.friction, 0.5, `${name}'s friction`))
                  .setRestitution(share(body.bounce, 0, `${name}'s bounce`, 1))
                  .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS)
                if (body.kind === "dynamic") shape.setDensity(positive(body.density, 1, `${name}'s density`))
                owners.set(space.createCollider(shape, rigid).handle, index)
              }
              const pushes = (body.kind === "dynamic" ? (body.pushes ?? []) : []).map((push) => {
                const at = pushTime(push.at, began, rate, name)
                if (!(at >= 0 && at < length)) {
                  mistake(`push ${name} during the simulation, from 0 to ${length} seconds, not at ${at}`)
                }
                return {
                  at,
                  velocity: finite(push.velocity, `${name}'s push velocity`) ?? [0, 0, 0],
                  spin: finite(push.spin, `${name}'s push spin`) ?? [0, 0, 0],
                }
              })
              const motion = { linear: rigid.linvel(), angular: rigid.angvel(), center: rigid.worldCom() }
              const readVelocity = () => {
                rigid.linvel(motion.linear)
                rigid.angvel(motion.angular)
              }
              return { part, name, rigid, body, pushes, motion, readVelocity }
            }),
          )
          // The world a joint without `to` is held to: a body that never moves, with nothing to hit.
          const ground = links.some((link) => link.to === undefined)
            ? space.createRigidBody(R.RigidBodyDesc.fixed())
            : undefined
          const frames = links.map((link) => {
            const holder = placed[link.holder]?.rigid
            const other = link.to === undefined ? ground : placed[link.to]?.rigid
            if (holder === undefined || other === undefined) return mistake(`join ${link.name}'s bodies`)
            const turn = holder.rotation()
            const own: Frame = { anchor: link.anchor, turn: link.axis === undefined ? still : alongX(link.axis) }
            const held = placedFrame(vector(holder.translation()), turn, own)
            const otherTurn = undo(other.rotation())
            const anchor = rotate(otherTurn, subtract(held.at, vector(other.translation())))
            const frame: Frame = { anchor, turn: times(otherTurn, held.turn) }
            const data =
              link.kind === "hinge"
                ? R.JointData.revolute(xyz(frame.anchor), xyz(own.anchor), { x: 1, y: 0, z: 0 })
                : link.kind === "slide"
                  ? R.JointData.prismatic(xyz(frame.anchor), xyz(own.anchor), { x: 1, y: 0, z: 0 })
                  : link.kind === "ball"
                    ? R.JointData.spherical(xyz(frame.anchor), xyz(own.anchor))
                    : R.JointData.fixed(xyz(frame.anchor), frame.turn, xyz(own.anchor), own.turn)
            // Rapier's first body is the one held to, so a positive angle or travel is the holder's.
            const made = space.createImpulseJoint(data, other, holder, true)
            made.setLocalFrame1(xyz(frame.anchor), frame.turn)
            made.setLocalFrame2(xyz(own.anchor), own.turn)
            made.setContactsEnabled(false)
            if (link.stops !== undefined && Schema.is(Schema.instanceOf(R.UnitImpulseJoint))(made)) {
              made.setLimits(link.stops.min, link.stops.max)
            }
            joints.push({
              name: link.name,
              kind: link.kind,
              holder: link.holder,
              to: link.to,
              own,
              other: frame,
              scale: 1,
              stops: [],
            })
            return { link, holder, other, own, frame }
          })
          // Open each joint by its start, from the rest its frames were taken at: turn the holder and
          // what hangs from it round the joint's line, or run them along it.
          for (const { link, holder, own } of frames) {
            if (link.start === 0) continue
            const held = placedFrame(vector(holder.translation()), holder.rotation(), own)
            const line = rotate(held.turn, [1, 0, 0])
            const [sine, cosine] = [Math.sin(link.start / 2), Math.cos(link.start / 2)]
            const turn: Quaternion =
              link.kind === "hinge" ? { x: line[0] * sine, y: line[1] * sine, z: line[2] * sine, w: cosine } : still
            const along = link.kind === "slide" ? link.start : 0
            for (const body of link.carried) {
              const rigid = placed[body]?.rigid
              if (rigid === undefined) continue
              const [x, y, z] = rotate(turn, subtract(vector(rigid.translation()), held.at))
              rigid.setTranslation(
                {
                  x: held.at[0] + x + line[0] * along,
                  y: held.at[1] + y + line[1] * along,
                  z: held.at[2] + z + line[2] * along,
                },
                true,
              )
              rigid.setRotation(times(turn, rigid.rotation()), true)
            }
          }
          // A stop is reached when the joint comes within `near` of it, and left once it's twice as
          // far, so a joint that rests on its stop reaches it once.
          const watched = frames.flatMap(({ link, holder, other, own, frame }) => {
            const stops = link.stops
            if (stops === undefined || stops.max === stops.min) return []
            const near = Math.min((stops.max - stops.min) / 4, link.kind === "hinge" ? 0.5 * radians : 0.002)
            const reading = () => {
              const held = placedFrame(vector(holder.translation()), holder.rotation(), own)
              const base = placedFrame(vector(other.translation()), other.rotation(), frame)
              const { angle, travel } = measure(link.kind, base, held)
              return link.kind === "hinge" ? angle : travel
            }
            const resting = (value: number, reach: number) =>
              value <= stops.min + reach ? "min" : value >= stops.max - reach ? "max" : undefined
            const start = link.start
            return [{ name: link.name, stops, near, reading, resting, last: start, speed: 0, at: resting(start, near) }]
          })
          const driven = placed.filter(({ body }) => body.kind === "kinematic")
          // Steps taken so far: the time is counted in steps, so it never drifts from `step / rate`.
          let taken = 0
          // The quaternion a body was last written with, to keep each the same side as the last.
          const last = new Float32Array(entries.length * 4)
          const write = (into: Float32Array) => {
            for (const [index, { rigid }] of placed.entries()) {
              const at = rigid.translation()
              const { x, y, z, w } = rigid.rotation()
              const o = index * 4
              const side =
                (last[o] ?? 0) * x + (last[o + 1] ?? 0) * y + (last[o + 2] ?? 0) * z + (last[o + 3] ?? 0) * w < 0
                  ? -1
                  : 1
              into.set([at.x, at.y, at.z, side * x, side * y, side * z, side * w], index * 7)
              last.set([side * x, side * y, side * z, side * w], o)
            }
          }
          const push = (
            rigid: Rapier.RigidBody,
            { velocity, spin }: { readonly velocity: Vec3; readonly spin: Vec3 },
          ) => {
            const v = rigid.linvel()
            const w = rigid.angvel()
            rigid.setLinvel({ x: v.x + velocity[0], y: v.y + velocity[1], z: v.z + velocity[2] }, true)
            rigid.setAngvel(
              { x: w.x + spin[0] * radians, y: w.y + spin[1] * radians, z: w.z + spin[2] * radians },
              true,
            )
          }
          // Contacts belong to bodies, even when several of their colliders meet at once.
          const touching = new Map<string, number>()
          const startedHere = new Map<string, number>()
          const touched = (next: number) => (first: number, second: number, started: boolean) => {
            const a = owners.get(first)
            const b = owners.get(second)
            if (a === undefined || b === undefined || a === b) return
            const key = Math.min(a, b) + "/" + Math.max(a, b)
            const active = touching.get(key) ?? 0
            if (!started) {
              if (active > 1) touching.set(key, active - 1)
              else touching.delete(key)
              return
            }
            touching.set(key, active + 1)
            const previous = startedHere.get(key)
            if (active && previous === undefined) return
            const [one, other] = a < b ? [placed[a], placed[b]] : [placed[b], placed[a]]
            if (one === undefined || other === undefined) return
            let fastest: number | undefined
            space.contactPair(space.getCollider(first), space.getCollider(second), (manifold) => {
              const normal = vector(manifold.normal())
              for (let i = 0; i < manifold.numSolverContacts(); i++) {
                const contact = manifold.solverContactPoint(i)
                if (!contact) continue
                const point = vector(contact)
                const relative = subtract(velocityAt(one.motion, point), velocityAt(other.motion, point))
                fastest = Math.max(fastest ?? 0, Math.abs(dot(relative, normal)))
              }
            })
            const speed = fastest ?? Math.hypot(...subtract(vector(one.motion.linear), vector(other.motion.linear)))
            const existing = previous === undefined ? undefined : contacts[previous]
            if (existing !== undefined) existing.speed = Math.max(existing.speed, speed)
            else {
              startedHere.set(key, contacts.length)
              contacts.push({ at: next, between: [one.part, other.part], speed })
            }
          }
          const advance = (step: number) => {
            const from = taken / rate
            const next = (taken + 1) / rate
            for (const { rigid, body, pushes, name, motion, readVelocity } of placed) {
              if (body.kind === "kinematic") {
                const to = body.placement(nowAt(next))
                const [x, y, z] = finite(to.position, `${name}'s position`) ?? [0, 0, 0]
                rigid.setNextKinematicTranslation({ x, y, z })
                rigid.setNextKinematicRotation(quaternionOf(to.rotation))
              }
              for (const each of pushes) if (each.at >= from - 1e-9 && each.at < next - 1e-9) push(rigid, each)
              // Keep the incoming motion before impulses from this step can change it.
              if (body.kind !== "fixed") rigid.worldCom(motion.center)
              if (body.kind === "dynamic") readVelocity()
            }
            space.timestep = step
            space.step(events)
            // Rapier derives the prescribed velocity from this step's target during the step.
            for (const item of driven) item.readVelocity()
            startedHere.clear()
            events.drainCollisionEvents(touched(next))
            for (const joint of watched) {
              const value = joint.reading()
              const speed = Math.abs(value - joint.last) * rate
              const reached = joint.resting(value, joint.near)
              if (reached !== undefined && reached !== joint.at) {
                stops.push({ at: next, joint: joint.name, end: reached, speed: Math.max(speed, joint.speed) })
              }
              // Near a stop it was on, it is still on it; coming in, it reaches it only at `near`.
              joint.at = reached ?? (joint.resting(value, 2 * joint.near) === joint.at ? joint.at : undefined)
              joint.last = value
              joint.speed = speed
            }
            taken++
          }
          return { write, advance }
        }),
    }).pipe(
      Effect.catchTag("SimulationError", (error) =>
        Effect.fail(
          new UnstableError({ body: named(entries[Math.floor(error.value / 7)]?.part ?? { body: "?" }), at: error.at }),
        ),
      ),
    )
    const made: Simulation<B> = {
      start: simulation.start,
      end: simulation.end,
      bodies: world.bodies,
      [saved]: {
        steps: simulation,
        slots,
        joints: joints.map((joint) => ({
          ...joint,
          stops: stops.flatMap(({ joint: name, at, end, speed }) =>
            name === joint.name
              ? [{ at: after(simulation.start, at), end, speed: joint.kind === "hinge" ? speed / radians : speed }]
              : [],
          ),
        })),
      },
      contacts: contacts.map(({ at, between, speed }) => ({ at: after(simulation.start, at), between, speed })),
      settled: Option.map(settledOf(simulation.records, simulation.steps, rate, entries), (seconds) =>
        after(simulation.start, seconds),
      ),
    }
    return made
  })

const sceneBodies = (assemblies: ReadonlyMap<string, Rigid.Assembly>) =>
  Effect.gen(function* () {
    const bodies = new Map<string, Body>()
    for (const [name, { options, parts }] of assemblies) {
      const [first, ...rest] = parts
      if (!first) return yield* new ShapeError({ body: name, reason: "give the body at least one collider" })
      const { kind, placement, ...settings } = options
      if (kind === "kinematic") {
        if (!placement) {
          return yield* new ShapeError({ body: name, reason: "set .placement(time => ...) for a kinematic body" })
        }
        bodies.set(name, { ...settings, kind, placement, shape: [first, ...rest] })
      } else if (kind === "fixed") bodies.set(name, { ...settings, kind, shape: [first, ...rest] })
      else {
        const solids = parts.filter((part): part is Solid & Start => part.kind !== "surface")
        const [head, ...tail] = solids
        if (!head || solids.length !== parts.length) {
          return yield* new ShapeError({ body: name, reason: "use solid colliders for a dynamic body" })
        }
        bodies.set(name, { ...settings, kind: "dynamic", shape: [head, ...tail] })
      }
    }
    return Object.fromEntries(bodies)
  })

/**
 * Simulates a world for its `length` and keeps every body's pose at every step, to read in any view
 * with `Physics.at`. Run it in the timeline, with `Physics.layer` given to the film: it starts at the
 * moment of the film it runs at, as a sound played there does, so a shot that cuts in later sees
 * the bodies where they are by then, and its contacts and `settled` are moments the timeline can wait
 * for with `Film.until`. Hand what it made to the views that draw the bodies: a frame reads the
 * steps either side of its moment and nothing else, so frame 500 is the same drawn alone, after
 * frame 900, in order or on another thread. Each process uses Rapier's deterministic build.
 * It steps again each time the timeline runs, so nothing an edit changed is ever kept.
 *
 * Fails with `ShapeError` for a shape that can't be made, and `UnstableError` for a body whose
 * pose stops being a number.
 *
 * ```ts
 * import { Film, Physics, Space, Video } from "corte-video"
 * import { Effect } from "effect"
 *
 * const h = Space.tags
 * const scene = h.group.children(
 *   h.rigidBody.type("fixed").name("floor").position([0, -0.1, 0])
 *     .children(h.box.geometry({ width: 40, height: 0.2, depth: 40 })),
 *   h.rigidBody.name("ball").position([-2, 3, 0]).velocity([2, 0, 0]).bounce(0.7)
 *     .children(h.sphere.geometry({ radius: 0.4 }).material({ color: "#C08040" })),
 * )
 *
 * export default Film.make({
 *   video: { width: 1280, height: 720, fps: 30 },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       const fall = yield* Physics.simulate({ scene, length: "6 seconds" })
 *       const ball = yield* Physics.follow(fall, "ball")
 *       const Wreck = Space.view({
 *         name: "Wreck",
 *         reads: { time: Video.Time },
 *         view: (h) => h.world
 *           .camera({ position: [2, 2, 7], target: ball(h.reads.time).position, projection: { kind: "perspective", fov: 40 } })
 *           .children(Physics.at(fall, h.reads.time)),
 *       })
 *       const Shot = Video.view({ name: "Shot", view: (h) => h.space(Wreck(h, {})) })
 *       yield* Film.shot(Shot, { length: "6 seconds" })
 *     }),
 * }).pipe(Film.provide(Physics.layer))
 * ```
 *
 * @also bake simulation
 * @category simulation
 */
export function simulate<R, C extends boolean>(
  world: Scene<R, C>,
): Effect.Effect<SceneSimulation<R, C>, ShapeError | UnstableError | JointError, Physics>
export function simulate<const B extends Bodies>(
  world: World<B>,
): Effect.Effect<Simulation<B>, ShapeError | UnstableError | JointError, Physics>
export function simulate(
  world: World<Bodies> | Scene<unknown, boolean>,
): Effect.Effect<
  Simulation<Bodies> | SceneSimulation<unknown, boolean>,
  ShapeError | UnstableError | JointError,
  Physics
> {
  return Effect.gen(function* () {
    const physics = yield* Physics
    if (world.scene === undefined) return yield* physics.simulate(world)
    const { scene, ...clock } = world
    const tree = yield* Effect.try({
      try: () => Rigid.compile(scene),
      catch: (error) =>
        Schema.is(Rigid.Invalid)(error)
          ? new ShapeError({ body: error.body, reason: error.reason })
          : Schema.is(Rigid.Unjoined)(error)
            ? new JointError({ joint: error.joint, reason: error.reason })
            : new ShapeError({ body: "scene", reason: String(error) }),
    })
    const bodies = yield* sceneBodies(tree.assemblies)
    const joints = new Map<string, Joint<NamedBodies>>()
    for (const { name, body, joint } of tree.joints.values()) {
      const { to, ...held } = joint
      joints.set(name, { ...held, body: { body }, ...(to === undefined ? {} : { to: { body: to } }) })
    }
    const recording = yield* physics.simulate({ ...clock, bodies, joints: Object.fromEntries(joints) })
    // A joint reads back in the units of the group its body is in, as its stops were given.
    const kept = recording[saved]
    return {
      start: recording.start,
      end: recording.end,
      settled: recording.settled,
      contacts: recording.contacts,
      [saved]: {
        ...kept,
        joints: kept.joints.map((joint) => {
          const scale = tree.joints.get(joint.name)?.scale ?? 1
          const stops =
            joint.kind === "slide" ? joint.stops.map((stop) => ({ ...stop, speed: stop.speed / scale })) : joint.stops
          return { ...joint, scale, stops }
        }),
      },
      [sampleScene]: tree.draw,
    } satisfies SceneSimulation<unknown, boolean>
  })
}

/**
 * What simulates a world: `Physics.layer` gives Rapier's. Its WebAssembly loads when the film is
 * prepared, before film time starts, so a timeline that simulates never waits on it.
 *
 * @category services
 */
export class Physics extends Context.Service<
  Physics,
  {
    readonly simulate: <const B extends Bodies>(
      world: World<B>,
    ) => Effect.Effect<Simulation<B>, ShapeError | UnstableError | JointError>
  }
>()("corte/Physics/Physics") {}

/**
 * Rapier, in the build that gives the same numbers on every machine. Give it to a film that
 * simulates with `Film.provide(Physics.layer)`.
 *
 * @category services
 */
export const layer: Layer.Layer<Physics> = Layer.effect(
  Physics,
  Effect.map(
    Effect.promise(async () => {
      const { default: R } = await import("@dimforge/rapier3d-deterministic-compat")
      await R.init()
      return R
    }),
    (R) => Physics.of({ simulate: (world) => run(R, world) }),
  ),
)

/**
 * Read a recorded scene at the view's moment for `.children(...)`. A simulation made with
 * `bodies` instead returns poses by name for `.placement(...)`. Between
 * two steps, its position moves in a straight line and its turn takes the shorter way, so a moment
 * between frames, under a shutter or in slow motion, reads between steps too. Before the start
 * every body is where it started, and past the length where it ended.
 *
 * @category simulation
 */
export function at<R, C extends boolean>(simulation: SceneSimulation<R, C>, now: Video.Now): Content<R, C>
export function at<B extends Bodies>(simulation: Simulation<B>, now: Video.Now): Poses<B>
export function at(
  simulation: Simulation<Bodies> | SceneSimulation<unknown, boolean>,
  now: Video.Now,
): Poses<Bodies> | Content<unknown, boolean> {
  const kept = simulation[saved]
  const values = Animation.sample(kept.steps, now)
  if (sampleScene in simulation) {
    return simulation[sampleScene](
      Object.fromEntries(kept.slots.map(({ name, first }) => [name, poseAt(values, first)])),
    )
  }
  return Object.fromEntries(
    kept.slots.map(
      ({ name, first, count }) =>
        [
          name,
          count === undefined
            ? poseAt(values, first)
            : Array.from({ length: count }, (_, i) => poseAt(values, first + i)),
        ] as const,
    ),
  )
}

const poseAt = (values: Float32Array, index: number): Pose => {
  const o = index * 7
  const [x = 0, y = 0, z = 0, qx = 0, qy = 0, qz = 0, qw = 1] = values.subarray(o, o + 7)
  const size = Math.hypot(qx, qy, qz, qw) || 1
  return { position: [x, y, z], rotation: turnsOf(basisOf([qx / size, qy / size, qz / size, qw / size])) }
}

/** A body a camera or another part was meant to follow is missing. @category errors */
export class UnknownBody extends Schema.TaggedError<UnknownBody>("corte/Physics/UnknownBody")("UnknownBody", {
  body: Schema.String,
  available: Schema.Array(Schema.String),
}) {
  override get message(): string {
    return `Physics.follow: no body named "${this.body}". Give h.rigidBody a .name(...) or choose ${this.available.join(", ")}`
  }
}

/**
 * Find a body's world-space track once in the timeline. Use the returned function at any moment
 * for a camera target or another part. Names come from `.name(...)`, then a key, then body-N.
 *
 * @also track object, body trajectory
 * @category simulation
 */
export const follow = (
  simulation: SceneSimulation<unknown>,
  name: string,
): Effect.Effect<(time: Video.Now) => Pose, UnknownBody> => {
  const { steps, slots } = simulation[saved]
  const slot = slots.find((s) => s.name === name)
  return slot === undefined
    ? Effect.fail(new UnknownBody({ body: name, available: slots.map((s) => s.name) }))
    : Effect.succeed((time: Video.Now) => poseAt(Animation.sample(steps, time), slot.first))
}

/**
 * Where a joint is at a moment: `position`, its anchor on the body that holds it, in the world, as
 * `Physics.follow` gives a body's; how far a hinge has turned round its axis from where its body
 * was placed, `angle` in degrees, and how far a slide has run along its axis, `travel`, positive the
 * way the axis points, in the units of the group its body is in. `gap` is how far apart the joint's
 * two sides are where it holds them together, in those units: about 0 while it holds, and more
 * when something pulls it harder than it can hold in a step.
 *
 * @category joints
 */
export type JointState<K extends Kind = Kind> = {
  readonly hinge: { readonly position: Vec3; readonly angle: number; readonly gap: number }
  readonly slide: { readonly position: Vec3; readonly travel: number; readonly gap: number }
  readonly ball: { readonly position: Vec3; readonly gap: number }
  readonly weld: { readonly position: Vec3; readonly gap: number }
}[K]

/**
 * A joint of a simulation, found by `Physics.joint`: `at` reads where it is at any moment, and a
 * hinge's or a slide's `stops` lists each time it reached one of its stops, in order.
 *
 * @category joints
 */
export type JointTrack<K extends Kind = Kind> = { readonly at: (now: Video.Now) => JointState<K> } & (K extends
  | "hinge"
  | "slide"
  ? { readonly stops: ReadonlyArray<Stop> }
  : unknown)

/** A joint a simulation was asked to read is missing, or is of another kind. @category errors */
export class UnknownJoint extends Schema.TaggedError<UnknownJoint>("corte/Physics/UnknownJoint")("UnknownJoint", {
  joint: Schema.String,
  kind: Schema.String,
  found: Schema.optionalKey(Schema.String),
  available: Schema.Array(Schema.String),
}) {
  override get message(): string {
    const others = this.available.length === 0 ? `It has no ${this.kind}` : `Choose ${this.available.join(", ")}`
    return this.found === undefined
      ? `Physics.joint: no ${this.kind} named "${this.joint}". ${others}`
      : `Physics.joint: "${this.joint}" is a ${this.found}, not a ${this.kind}. Read it as a ${this.found}, or ${others.toLowerCase()}`
  }
}

const poseOf = (values: Float32Array, index: number | undefined) => {
  if (index === undefined) return { position: [0, 0, 0] as Vec3, turn: still }
  const o = index * 7
  const [x = 0, y = 0, z = 0, qx = 0, qy = 0, qz = 0, qw = 1] = values.subarray(o, o + 7)
  const size = Math.hypot(qx, qy, qz, qw) || 1
  return { position: [x, y, z] as Vec3, turn: { x: qx / size, y: qy / size, z: qz / size, w: qw / size } }
}

const stateAt = (joint: Hinged, values: Float32Array) => {
  const own = poseOf(values, joint.holder)
  const other = poseOf(values, joint.to)
  const held = placedFrame(own.position, own.turn, joint.own)
  const { angle, travel, gap } = measure(joint.kind, placedFrame(other.position, other.turn, joint.other), held)
  return { position: held.at, angle: angle / radians + 0, travel: travel / joint.scale, gap: gap / joint.scale }
}

/**
 * Find a joint once in the timeline, by its name and its kind: its key in `joints`, or in a scene,
 * the `name` given to `h.joint`, its body's name when left out. `at` reads where it is at any
 * moment, to check a mechanism moves as it should or to time a cut to a lid that's open halfway,
 * and `stops` says when a hinge or a slide reached a stop, to sound a slam there. Fails with
 * `UnknownJoint`, which lists the joints of that kind there are.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Physics, Sound } from "corte-video"
 * import { Foley } from "corte-video/kit"
 *
 * export const slams = (run: Physics.SceneSimulation) =>
 *   Effect.gen(function* () {
 *     const gate = yield* Physics.joint(run, "gate", "hinge")
 *     for (const stop of gate.stops) {
 *       yield* Effect.forkScoped(
 *         Effect.andThen(Film.until(stop.at), Sound.play(Foley.clack(), { gain: Math.min(1, stop.speed / 300) })),
 *       )
 *     }
 *     return gate.at
 *   })
 * ```
 *
 * @category joints
 */
export function joint<B extends Bodies, const K extends Kind>(
  simulation: Simulation<B> | SceneSimulation<unknown>,
  name: string,
  kind: K,
): Effect.Effect<JointTrack<K>, UnknownJoint>
export function joint(
  simulation: Simulation<Bodies> | SceneSimulation<unknown>,
  name: string,
  kind: Kind,
): Effect.Effect<{ readonly at: (now: Video.Now) => JointState; readonly stops?: ReadonlyArray<Stop> }, UnknownJoint> {
  const { steps, joints } = simulation[saved]
  const found = joints.find((each) => each.name === name)
  if (found?.kind !== kind) {
    const available = joints.filter((each) => each.kind === kind).map((each) => each.name)
    return Effect.fail(
      new UnknownJoint({ joint: name, kind, available, ...(found === undefined ? {} : { found: found.kind }) }),
    )
  }
  const at = (now: Video.Now): JointState => {
    const { position, angle, travel, gap } = stateAt(found, Animation.sample(steps, now))
    return kind === "hinge"
      ? { position, angle, gap }
      : kind === "slide"
        ? { position, travel, gap }
        : { position, gap }
  }
  return Effect.succeed(kind === "hinge" || kind === "slide" ? { at, stops: found.stops } : { at })
}
