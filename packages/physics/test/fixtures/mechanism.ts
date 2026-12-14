import { Effect } from "effect"
import { type Moment, Physics, Space, Video } from "corte-video"

// A crank, a rod and a piston: the crank turns as the film says, the rod is held to the crank's pin
// by one hinge and to the piston by another, and the piston runs on a slide in the frame, between
// two stops. Every number is worked out from `radius` and `length`, so a revision changes those two.
const h = Space.tags

export interface Sizes {
  readonly radius: number
  readonly length: number
  /** Degrees a second the crank turns at. */
  readonly speed: number
  /** How far the piston may run back from where it starts, and on past it. */
  readonly back?: number
  readonly on?: number
}

export const mechanism = ({ radius, length, speed, back = 2 * radius, on = 0.01 }: Sizes) =>
  h.group(
    h.rigidBody
      .type("fixed")
      .name("frame")
      .position([radius + length, -0.4, 0])
      .children(h.box.geometry({ width: 2, height: 0.2, depth: 0.6 })),
    h.rigidBody
      .type("kinematic")
      .name("crank")
      .placement((now) => ({ rotation: [0, 0, speed * now.age] }))
      .collider({ kind: "box", width: radius, height: 0.1, depth: 0.1, position: [radius / 2, 0, 0] })
      .children(h.box.geometry({ width: radius, height: 0.1, depth: 0.1 }).position([radius / 2, 0, 0])),
    h.rigidBody
      .name("rod")
      .position([radius + length / 2, 0, 0.2])
      .children(
        h.box.geometry({ width: length, height: 0.08, depth: 0.08 }),
        h.joint.hinge({ name: "pin", to: "crank", anchor: [-length / 2, 0, 0], axis: [0, 0, 1] }),
        h.joint.hinge({ name: "wrist", to: "piston", anchor: [length / 2, 0, 0], axis: [0, 0, 1] }),
      ),
    h.rigidBody
      .name("piston")
      .position([radius + length, 0, 0])
      .children(
        h.box.geometry({ width: 0.3, height: 0.3, depth: 0.3 }),
        h.joint.slide({ to: "frame", axis: [1, 0, 0], min: -back, max: on }),
      ),
  )

/** The tests' crank: half a unit round, a rod three times as long, a quarter turn a second. */
export const sizes: Sizes = { radius: 0.5, length: 1.5, speed: 90 }

/** Where the piston is along x, for a crank turned by `degrees`. */
export const pistonAt = ({ radius, length }: Sizes, degrees: number) => {
  const turn = (degrees * Math.PI) / 180
  return radius * Math.cos(turn) + Math.sqrt(length ** 2 - (radius * Math.sin(turn)) ** 2)
}

export const run = (sizes: Sizes, length: Moment.Span = "4 seconds") =>
  Physics.simulate({ scene: mechanism(sizes), length, gravity: [0, 0, 0] })

const at = (frame: number) => Video.makeNow({ age: frame / 30, fps: 30, length: "4 seconds" })

/** Every body's pose and every joint's state on `frames` of a 30 fps film, and every stop: what a film reads. */
export const readings = (made: Physics.SceneSimulation, frames: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const bodies = yield* Effect.forEach(["crank", "rod", "piston"], (name) => Physics.follow(made, name))
    const hinges = yield* Effect.forEach(["pin", "wrist"], (name) => Physics.joint(made, name, "hinge"))
    const slide = yield* Physics.joint(made, "piston", "slide")
    return frames.map((frame) => [
      frame,
      bodies.map((body) => body(at(frame))),
      hinges.map((hinge) => hinge.at(at(frame))),
      slide.at(at(frame)),
    ])
  })
