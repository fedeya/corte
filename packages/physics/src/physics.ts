import * as Animation from "@corte/core/Animation"
import * as Moment from "@corte/core/Moment"
import type { Mesh, Vec3 } from "@corte/core/Space"
import * as Video from "@corte/core/Video"
import type { Placement } from "@corte/space/Space"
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
 * @category shapes
 */
export type Solid =
  | { readonly kind: "box"; readonly width?: number; readonly height?: number; readonly depth?: number }
  | { readonly kind: "sphere"; readonly radius?: number }
  | { readonly kind: "cylinder"; readonly radius?: number; readonly height?: number }
  | { readonly kind: "hull"; readonly mesh: Mesh }

/**
 * A mesh's own triangles, hollow, for what doesn't move on its own: ground with hills in it, a bowl,
 * a ramp. A body that falls takes a `Solid`.
 *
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
 * @category bodies
 */
export interface Dynamic extends Start, Finish {
  readonly kind: "dynamic"
  readonly shape: Solid
  readonly velocity?: Vec3
  readonly spin?: Vec3
  readonly density?: number
  readonly drag?: number
  readonly pushes?: ReadonlyArray<Push>
}

/**
 * A body that never moves: a floor, a wall, a shelf. Others hit it and rest on it.
 *
 * @category bodies
 */
export interface Fixed extends Start, Finish {
  readonly kind: "fixed"
  readonly shape: Solid | Surface
}

/**
 * A body the film moves, however hard what it hits pushes back: a paddle, a hand, a door. Its
 * `placement` says where it is at each step, from the simulation's moment as a view reads its own:
 * `now.age` seconds since the simulation started and `now.at` the moment of the film, so windows
 * and marks work as in a view (`Animation.progress(now, { start: hit, length: "0.3 seconds" })`).
 *
 * @category bodies
 */
export interface Kinematic extends Finish {
  readonly kind: "kinematic"
  readonly shape: Solid | Surface
  readonly placement: (now: Video.Now) => Start
}

/**
 * A body of a world: one that falls, one fixed in place, or one the film moves.
 *
 * @category bodies
 */
export type Body = Dynamic | Fixed | Kinematic

/**
 * The bodies of a world by name: a body, or a list of them, such as a stack of crates.
 *
 * @category bodies
 */
export type Bodies = { readonly [name: string]: Body | ReadonlyArray<Body> }

/**
 * What `Physics.simulate` steps: `bodies` by name, for `length` from where it starts, `rate` steps a
 * second (120 by default) and `gravity` in units a second squared (`[0, -9.81, 0]` by default, a
 * unit being a meter). Nothing in it is random: scatter starting places with `Animation.random`.
 *
 * @category models
 */
export interface World<B extends Bodies> {
  readonly bodies: B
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
 * @category models
 */
export interface Contact<B extends Bodies> {
  readonly at: Moment.Moment
  readonly between: readonly [Part<B>, Part<B>]
  readonly speed: number
}

/**
 * A world, simulated: every body's pose at every step, read with `Physics.at`. It starts at `start`,
 * the moment of the film the timeline ran it at, and ends at `end`. `contacts` lists where bodies
 * started to touch, in order, and `settled` the moment every body that falls came to rest for good,
 * if it did before the end.
 *
 * @category models
 */
export interface Simulation<B extends Bodies> {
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
const recorded = new WeakMap<object, { readonly steps: Animation.Simulation; readonly slots: ReadonlyArray<Slot> }>()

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

const run = <B extends Bodies>(R: Rapier, world: World<B>): Effect.Effect<Simulation<B>, ShapeError | UnstableError> =>
  Effect.gen(function* () {
    const rate = world.rate ?? 120
    const length = Span.read(world.length, "Physics.simulate length") / Moment.flicksPerSecond
    const gravity = finite(world.gravity, "gravity") ?? [0, -9.81, 0]
    const { entries, slots } = layoutOf(world.bodies)
    if (entries.length === 0) mistake("give the world at least one body")
    const contacts: Array<{
      readonly at: number
      readonly between: readonly [Part<B>, Part<B>]
      readonly speed: number
    }> = []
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
              const shape = yield* collider(R, body.shape, name)
              shape
                .setFriction(share(body.friction, 0.5, `${name}'s friction`))
                .setRestitution(share(body.bounce, 0, `${name}'s bounce`, 1))
                .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS)
              if (body.kind === "dynamic") shape.setDensity(positive(body.density, 1, `${name}'s density`))
              const attached = space.createCollider(shape, rigid)
              owners.set(attached.handle, index)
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
              return { part, name, rigid, attached, body, pushes, motion, readVelocity }
            }),
          )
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
          const touched = (next: number) => (first: number, second: number, started: boolean) => {
            const a = owners.get(first)
            const b = owners.get(second)
            if (!started || a === undefined || b === undefined) return
            const [one, other] = a < b ? [placed[a], placed[b]] : [placed[b], placed[a]]
            if (one === undefined || other === undefined) return
            let fastest: number | undefined
            space.contactPair(one.attached, other.attached, (manifold) => {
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
            contacts.push({ at: next, between: [one.part, other.part], speed })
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
            events.drainCollisionEvents(touched(next))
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
      contacts: contacts.map(({ at, between, speed }) => ({ at: after(simulation.start, at), between, speed })),
      settled: Option.map(settledOf(simulation.records, simulation.steps, rate, entries), (seconds) =>
        after(simulation.start, seconds),
      ),
    }
    recorded.set(made, { steps: simulation, slots })
    return made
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
 * const crate = { width: 0.6, height: 0.6, depth: 0.6 }
 *
 * const fall = Physics.simulate({
 *   length: "4 seconds",
 *   bodies: {
 *     floor: { kind: "fixed", shape: { kind: "box", width: 8, height: 0.2, depth: 8 }, position: [0, -0.1, 0] },
 *     crates: Array.from({ length: 6 }, (_, i) => ({
 *       kind: "dynamic" as const,
 *       shape: { kind: "box" as const, ...crate },
 *       position: [0.1 * (i % 2), 0.4 + i * 0.7, 0] as const,
 *       rotation: [0, i * 17, 8] as const,
 *     })),
 *   },
 * })
 *
 * export default Film.make({
 *   video: { width: 1280, height: 720, fps: 30 },
 *   timeline: () =>
 *     Effect.gen(function* () {
 *       const pile = yield* fall
 *       const Pile = Space.view({
 *         name: "Pile",
 *         reads: { time: Video.Time },
 *         view: (h) => {
 *           const poses = Physics.at(pile, h.reads.time)
 *           return h.world
 *             .camera({ position: [3, 2.5, 5], target: [0, 1, 0], projection: { kind: "perspective", fov: 40 } })
 *             .children(
 *               h.box.geometry({ width: 8, height: 0.2, depth: 8 }).placement(poses.floor),
 *               ...poses.crates.map((pose) => h.box.geometry(crate).placement(pose).material({ color: "#C08040" })),
 *             )
 *         },
 *       })
 *       const Shot = Video.view({ name: "Shot", view: (h) => h.space(Pile(h, {})) })
 *       yield* Film.shot(Shot, { length: "4 seconds" })
 *     }),
 * }).pipe(Film.provide(Physics.layer))
 * ```
 *
 * @category simulation
 */
export const simulate = <const B extends Bodies>(
  world: World<B>,
): Effect.Effect<Simulation<B>, ShapeError | UnstableError, Physics> =>
  Effect.gen(function* () {
    const physics = yield* Physics
    return yield* physics.simulate(world)
  })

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
    ) => Effect.Effect<Simulation<B>, ShapeError | UnstableError>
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
 * Every body's pose at the view's moment, by name as the world gave them, for `.placement`: between
 * two steps, its position moves in a straight line and its turn takes the shorter way, so a moment
 * between frames, under a shutter or in slow motion, reads between steps too. Before the start
 * every body is where it started, and past the length where it ended.
 *
 * @category simulation
 */
export function at<B extends Bodies>(simulation: Simulation<B>, now: Video.Now): Poses<B>
export function at(simulation: Simulation<Bodies>, now: Video.Now): Poses<Bodies> {
  const kept = recorded.get(simulation)
  if (kept === undefined) {
    throw new Cause.IllegalArgumentError("Physics.at reads a simulation Physics.simulate made, not a copy of one")
  }
  const values = Animation.sample(kept.steps, now)
  const pose = (index: number): Pose => {
    const o = index * 7
    const [x = 0, y = 0, z = 0, qx = 0, qy = 0, qz = 0, qw = 1] = values.subarray(o, o + 7)
    const size = Math.hypot(qx, qy, qz, qw) || 1
    return { position: [x, y, z], rotation: turnsOf(basisOf([qx / size, qy / size, qz / size, qw / size])) }
  }
  return Object.fromEntries(
    kept.slots.map(
      ({ name, first, count }) =>
        [name, count === undefined ? pose(first) : Array.from({ length: count }, (_, i) => pose(first + i))] as const,
    ),
  )
}
