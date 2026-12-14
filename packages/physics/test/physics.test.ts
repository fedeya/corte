import { expect, layer } from "@effect/vitest"
import { Effect, Exit, Layer, Option } from "effect"
import { TestClock } from "effect/testing"
import { Digest } from "effect/crypto"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Animation, Moment, Physics, Video } from "corte-video"
import { services } from "../../../tests/support.ts"

import { everything } from "./fixtures/read.ts"
import { type bodies, world } from "./fixtures/world.ts"

const now = (frame: number, fps = 30) => Video.makeNow({ age: frame / fps, fps, length: "20 seconds" })

const digest = (poses: Physics.Poses<typeof bodies>) => JSON.stringify(poses)
const hash = (text: string) =>
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, new TextEncoder().encode(text)))
const seconds = (moment: Moment.Moment) => Moment.toSeconds(moment)

layer(Layer.mergeAll(Physics.layer, services, Digest.layerWebCrypto))("Physics", (it) => {
  it.effect("reads frame 500 the same alone, after a later frame, after every frame before it and in parallel", () =>
    Effect.gen(function* () {
      const alone = digest(Physics.at(yield* Physics.simulate(world), now(500)))

      const seeking = yield* Physics.simulate(world)
      Physics.at(seeking, now(599))
      Physics.at(seeking, now(12))
      expect(digest(Physics.at(seeking, now(500)))).toBe(alone)

      const sequence = yield* Physics.simulate(world)
      let last = ""
      for (let frame = 0; frame <= 500; frame++) last = digest(Physics.at(sequence, now(frame)))
      expect(last).toBe(alone)

      const parallel = yield* Effect.all(
        Array.from({ length: 4 }, () =>
          Effect.map(Physics.simulate(world), (made) => digest(Physics.at(made, now(500)))),
        ),
        { concurrency: "unbounded" },
      )
      expect(new Set(parallel)).toEqual(new Set([alone]))
    }),
  )

  it.effect("reads the same in a separate process", () =>
    Effect.gen(function* () {
      const here = yield* hash(everything(yield* Physics.simulate(world)))
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const there = yield* spawner.string(
        ChildProcess.make("bun", [new URL("./fixtures/records.ts", import.meta.url).pathname]),
      )
      expect(there.trim()).toBe(here)
    }),
  )

  it.effect("keeps every body name and empty list at its recorded position in the world", () =>
    Effect.gen(function* () {
      const box = { kind: "fixed", shape: { kind: "box" }, position: [2, 0, 0] } as const
      const bodies = { empty: [], ["__proto__"]: box, boxes: [box], last: [] }
      const made = yield* Physics.simulate({ length: "1 second", bodies })
      const poses = Physics.at(made, now(1))
      expect(poses.empty).toEqual([])
      expect(poses.last).toEqual([])
      expect(Object.keys(poses)).toEqual(Object.keys(bodies))
      expect(poses["__proto__"].position).toEqual([2, 0, 0])
      expect(poses.boxes[0]).toEqual(poses["__proto__"])
    }),
  )

  it.effect("drops a tower that falls, rests and is read between steps", () =>
    Effect.gen(function* () {
      const made = yield* Physics.simulate(world)
      expect(seconds(made.start)).toBe(0)
      expect(seconds(made.end)).toBe(20)
      const start = Physics.at(made, now(0))
      expect(start.floor).toEqual({ position: [0, expect.closeTo(-0.1, 6), 0], rotation: [0, 0, 0] })
      expect(start.tower[1]?.position[1]).toBeCloseTo(1.1, 5)
      expect(start.tower[2]?.rotation).toEqual([expect.closeTo(0, 5), expect.closeTo(46, 5), expect.closeTo(4, 5)])
      // Before the start it is the start, and past the end the end.
      expect(digest(Physics.at(made, Video.makeNow({ age: -1, fps: 30, length: "20 seconds" })))).toBe(digest(start))
      const end = Physics.at(made, now(600))
      expect(digest(Physics.at(made, Video.makeNow({ age: 40, fps: 30, length: "40 seconds" })))).toBe(digest(end))
      // Everything that fell ended up resting on the floor or on what's on it.
      for (const pose of end.tower) expect(pose.position[1]).toBeGreaterThan(0.25)
      expect(end.ball.position[1]).toBeCloseTo(0.3, 1)
      // Between two steps it is between them: half a step on, half the way.
      const a = Physics.at(made, Video.makeNow({ age: 1, fps: 120, length: "20 seconds" }))
      const b = Physics.at(made, Video.makeNow({ age: 1 + 1 / 120, fps: 120, length: "20 seconds" }))
      const half = Physics.at(made, Video.makeNow({ age: 1 + 1 / 240, fps: 240, length: "20 seconds" }))
      const y = (poses: typeof a) => poses.tower[7]?.position[1] ?? Number.NaN
      expect(y(half)).toBeCloseTo((y(a) + y(b)) / 2, 5)
      expect(y(a)).toBeGreaterThan(y(b))
      // It came to rest before the end.
      const settled = Option.getOrThrow(made.settled)
      expect(seconds(settled)).toBeGreaterThan(1)
      expect(seconds(settled)).toBeLessThan(20)
    }),
  )

  it.effect("lists where bodies met, in order, with how fast they met", () =>
    Effect.gen(function* () {
      const made = yield* Physics.simulate(world)
      const hits = made.contacts.filter((hit) => hit.speed > 1)
      expect(hits.length).toBeGreaterThan(3)
      const times = made.contacts.map((hit) => seconds(hit.at))
      expect(times).toEqual([...times].sort((x, y) => x - y))
      // The ball lands on the floor, then rolls into the bottom crate at about 4.5 units a second.
      const ball = hits.filter((hit) => hit.between.some((part) => part.body === "ball"))
      expect(ball.map(({ between: [a, b] }) => `${a.body}${a.index ?? ""}-${b.body}`)).toEqual([
        "floor-ball",
        "tower0-ball",
      ])
      expect(ball[1]?.speed).toBeGreaterThan(3)
      const first = made.contacts[0]
      expect(first?.between[0].body).toBe("floor")
    }),
  )

  it.effect("measures a spinning arm at the impact point even when its center stays still", () =>
    Effect.gen(function* () {
      for (const kind of ["dynamic", "kinematic"] as const) {
        const shape = { kind: "box", width: 4, height: 0.1, depth: 0.2 } as const
        const arm: Physics.Body =
          kind === "dynamic"
            ? { kind, shape, spin: [0, 0, 90] }
            : { kind, shape, placement: (time) => ({ rotation: [0, 0, 90 * time.age] }) }
        const made = yield* Physics.simulate({
          length: "1 second",
          gravity: [0, 0, 0],
          bodies: { arm, ball: { kind: "dynamic", shape: { kind: "sphere", radius: 0.15 }, position: [1, 1, 0] } },
        })
        // Speed along the normal is angular speed times the distance along the arm to the ball.
        const expected = (Math.PI / 2) * Math.sqrt(2 - 0.2 ** 2)
        expect(made.contacts[0]?.speed, kind).toBeCloseTo(expected, 1)
      }
    }),
  )

  it.effect("gives back the turns a body started with, in Space's degrees", () =>
    Effect.gen(function* () {
      const turned = yield* Physics.simulate({
        length: "0.1 seconds",
        gravity: [0, 0, 0],
        bodies: {
          held: { kind: "dynamic", shape: { kind: "box" }, rotation: [30, -70, 125] },
          steep: { kind: "dynamic", shape: { kind: "box" }, rotation: [10, 90, 0] },
        },
      })
      const start = Physics.at(turned, now(0))
      const [x, y, z] = start.held.rotation
      expect([x, y, z].map((v) => Math.round(v * 1000) / 1000)).toEqual([30, -70, 125])
      // A quarter turn round y, where x and z turn round the same line, still reads as one.
      expect(start.steep.rotation[1]).toBeCloseTo(90, 3)
    }),
  )

  it.effect("counts push frames on the simulation clock regardless of the drawing rate", () =>
    Effect.gen(function* () {
      const made = yield* Physics.simulate({
        length: "1 second",
        rate: 10,
        gravity: [0, 0, 0],
        bodies: {
          ball: {
            kind: "dynamic",
            shape: { kind: "sphere", radius: 0.2 },
            pushes: [
              { at: "1 frame", velocity: [0, 4, 0] },
              { at: "3 frames", velocity: [0, -4, 0] },
            ],
          },
        },
      })
      const height = (frame: number) => Physics.at(made, now(frame, 30)).ball.position[1]
      expect(height(3)).toBeCloseTo(0, 5)
      expect(height(6)).toBeCloseTo(0.4, 5)
      expect(height(12)).toBeCloseTo(0.8, 5)
    }),
  )

  it.effect("follows a body the film moves and pushes bodies when it says", () =>
    Effect.gen(function* () {
      const made = yield* Physics.simulate({
        length: "2 seconds",
        bodies: {
          floor: { kind: "fixed", shape: { kind: "box", width: 20, height: 0.2, depth: 4 }, position: [0, -0.1, 0] },
          paddle: {
            kind: "kinematic",
            shape: { kind: "box", width: 0.2, height: 1, depth: 1 },
            placement: (now) => ({ position: [-2 + 2 * Animation.progress(now, { length: "1 second" }), 0.5, 0] }),
          },
          block: {
            kind: "dynamic",
            shape: { kind: "box", width: 0.5, height: 0.5, depth: 0.5 },
            position: [0, 0.25, 0],
          },
          jumper: {
            kind: "dynamic",
            shape: { kind: "sphere", radius: 0.25 },
            position: [5, 0.25, 0],
            pushes: [{ at: "0.5 seconds", velocity: [0, 4, 0] }],
          },
        },
      })
      const at = (age: number) => Physics.at(made, Video.makeNow({ age, fps: 30, length: "2 seconds" }))
      expect(at(0.5).paddle.position[0]).toBeCloseTo(-1, 5)
      // The paddle reached the block and shoved it along.
      expect(at(2).block.position[0]).toBeGreaterThan(0.2)
      expect(at(0.4).jumper.position[1]).toBeCloseTo(0.25, 2)
      expect(at(0.75).jumper.position[1]).toBeGreaterThan(0.6)
    }),
  )

  it.effect("says which shape it couldn't make and which body blew up", () =>
    Effect.gen(function* () {
      const flat = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
      const mesh = { positions: flat, normals: flat, triangles: new Uint32Array([0, 1, 2]) }
      const error = yield* Effect.flip(
        Physics.simulate({ length: "1 second", bodies: { sheet: { kind: "dynamic", shape: { kind: "hull", mesh } } } }),
      )
      expect(error._tag).toBe("ShapeError")
      expect(error.message).toContain("sheet")
      const exit = yield* Effect.exit(
        Physics.simulate({
          length: "1 second",
          bodies: { rock: { kind: "dynamic", shape: { kind: "box" }, density: -1 } },
        }),
      )
      expect(Exit.isFailure(exit) && String(exit.cause)).toContain("rock's density")
    }),
  )

  it.effect("steps any state of the film's own and reads it between steps", () =>
    Effect.gen(function* () {
      const made = yield* Animation.simulate({
        rate: 10,
        length: "1 second",
        values: 2,
        start: () =>
          Effect.sync(() => {
            let t = 0
            return { write: (into) => into.set([t, t * t]), advance: (seconds) => void (t += seconds) }
          }),
      })
      expect(made.steps).toBe(10)
      const [t = 0, square = 0] = Animation.sample(made, Video.makeNow({ age: 0.25, fps: 40, length: "1 second" }))
      expect(t).toBeCloseTo(0.25, 6)
      // Straight between the steps at 0.2 and 0.3.
      expect(square).toBeCloseTo((0.04 + 0.09) / 2, 6)
      const blown = yield* Effect.flip(
        Animation.simulate({
          rate: 10,
          length: "1 second",
          values: 1,
          start: () =>
            Effect.succeed({
              write: (into: Float32Array) => into.set([made.steps > 0 ? Number.NaN : 0]),
              advance: () => {},
            }),
        }),
      )
      expect(blown).toMatchObject({ _tag: "SimulationError", step: 0, value: 0 })
    }),
  )

  it.effect("starts where the timeline runs it, so a later shot sees the bodies where they are by then", () =>
    Effect.gen(function* () {
      yield* TestClock.adjust("2 seconds")
      const made = yield* Physics.simulate(world)
      expect(seconds(made.start)).toBe(2)
      expect(seconds(made.end)).toBe(22)
      expect(made.contacts.every((hit) => seconds(hit.at) >= 2)).toBe(true)
      // A view whose own clock starts at 3 seconds into the film, as a shot cut in there does.
      const cut = (age: number) =>
        Video.makeNow({ age, fps: 30, length: "5 seconds", at: Moment.makeUnsafe(`${3 + age} seconds`) })
      const fresh = yield* Effect.provide(Physics.simulate(world), TestClock.layer())
      expect(JSON.stringify(Physics.at(made, cut(0)))).toBe(JSON.stringify(Physics.at(fresh, now(30))))
      // Before its start, every body is where it started.
      const early = Video.makeNow({ age: 1, fps: 30, length: "5 seconds", at: Moment.makeUnsafe("1 second") })
      expect(JSON.stringify(Physics.at(made, early))).toBe(JSON.stringify(Physics.at(fresh, now(0))))
    }),
  )
})
