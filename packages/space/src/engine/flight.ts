import * as V from "@corte/runtime/Vector"
import type { Vec } from "@corte/runtime/Vector"
import type { Plane } from "./pass.ts"

export type Contact = Plane &
  (
    | { readonly response: "stop" | "kill"; readonly restitution?: never }
    | { readonly response: "bounce"; readonly restitution: number }
  )

export const advance = (p: Vec, v: Vec, t: number): Vec => [p[0] + t * v[0], p[1] + t * v[1], p[2] + t * v[2]]

const sample = (p: Vec, v: Vec, a: Vec, t: number) => ({
  position: advance(p, advance(v, a, t / 2), t),
  velocity: advance(v, a, t),
})

// First inward crossing of h + vt + at²/2. Use the conjugate root
// when the particle is already descending to avoid losing a short flight.
const crossing = (h: number, v: number, a: number) => {
  if (h === 0 && (v < 0 || (v === 0 && a <= 0))) return 0
  if (a >= 0 && v >= 0) return Infinity
  const d = v * v - 2 * a * h
  if (d < 0) return Infinity
  return v < 0 ? (2 * h) / (Math.sqrt(d) - v) : (-v - Math.sqrt(d)) / a
}

// The durations of successive bounces form a geometric series. Locate the
// current flight directly, even after thousands of impacts or after settling.
const rebound = (elapsed: number, speed: number, a: number, restitution: number) => {
  if (a >= 0) return { height: elapsed * (speed + (a * elapsed) / 2), speed: speed + a * elapsed }
  const period = (-2 * speed) / a
  if (period === 0) return { height: 0, speed: 0 }
  // At a representable contact time, use the outgoing velocity even if
  // subtracting the first hit placed the sample a few ulps before impact.
  const tolerance = 8 * Number.EPSILON * Math.max(period, elapsed)
  let t = elapsed % period
  if (restitution < 1) {
    const limit = period / (1 - restitution)
    if (elapsed >= limit) return { height: 0, speed: 0 }
    const log = Math.log(restitution)
    const count = Math.floor(Math.log1p(-elapsed / limit) / log)
    t = Math.max(0, elapsed + limit * Math.expm1(count * log))
    speed *= restitution ** count
  }
  if (t > 0 && (-2 * speed) / a - t <= tolerance) return { height: 0, speed: speed * restitution }
  return { height: Math.max(0, t * (speed + (a * t) / 2)), speed: speed + a * t }
}

export const flight = (p: Vec, v: Vec, a: Vec, t: number, contact?: Contact) => {
  if (!contact) return sample(p, v, a, t)
  const { normal, point, response } = contact
  const height = V.dot(V.subtract(p, point), normal)
  if (height < 0) return undefined
  const speed = V.dot(v, normal)
  const gravity = V.dot(a, normal)
  const hit = crossing(height, speed, gravity)
  if (hit > t) return sample(p, v, a, t)
  if (response === "kill") return undefined
  const impact = sample(p, v, a, hit)
  if (contact.response !== "bounce") return { position: impact.position, velocity: [0, 0, 0] satisfies Vec }
  const outgoing = Math.max(0, -V.dot(impact.velocity, normal)) * contact.restitution
  const after = rebound(t - hit, outgoing, gravity, contact.restitution)
  // No friction. The two tangential components follow the original flight.
  const free = sample(p, v, a, t)
  return {
    position: advance(free.position, normal, after.height - V.dot(V.subtract(free.position, point), normal)),
    velocity: advance(free.velocity, normal, after.speed - V.dot(free.velocity, normal)),
  }
}
