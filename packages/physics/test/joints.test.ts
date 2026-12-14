import { expect, layer, it as test } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { Digest } from "effect/crypto"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { Animation, Moment, Physics, Space, Video } from "corte-video"
import { services } from "../../../tests/support.ts"
import { mechanism, pistonAt, readings, run, sizes } from "./fixtures/mechanism.ts"

const h = Space.tags
const now = (age: number, length: Moment.Span = "4 seconds") => Video.makeNow({ age, fps: 30, length })
const seconds = (moment: Moment.Moment) => Moment.toSeconds(moment)
type Vec3 = readonly [number, number, number]
// Where a group placed at `position`, turned by `rotation` (round x, then y, then z) and scaled
// by `scale` puts a point of its own.
const placeIn = (
  { position, rotation, scale }: { readonly position: Vec3; readonly rotation: Vec3; readonly scale: number },
  [x, y, z]: Vec3,
): Vec3 => {
  const [a, b, c] = [rotation[0], rotation[1], rotation[2]].map((degrees) => (degrees * Math.PI) / 180)
  if (a === undefined || b === undefined || c === undefined) return position
  const turnX = (p: Vec3): Vec3 => [
    p[0],
    p[1] * Math.cos(a) - p[2] * Math.sin(a),
    p[1] * Math.sin(a) + p[2] * Math.cos(a),
  ]
  const turnY = (p: Vec3): Vec3 => [
    p[0] * Math.cos(b) + p[2] * Math.sin(b),
    p[1],
    -p[0] * Math.sin(b) + p[2] * Math.cos(b),
  ]
  const turnZ = (p: Vec3): Vec3 => [
    p[0] * Math.cos(c) - p[1] * Math.sin(c),
    p[0] * Math.sin(c) + p[1] * Math.cos(c),
    p[2],
  ]
  const [px, py, pz] = turnZ(turnY(turnX([x * scale, y * scale, z * scale])))
  return [position[0] + px, position[1] + py, position[2] + pz]
}
// Each of three numbers within `digits` decimal places of what was expected.
const expectNear = (actual: Vec3, expected: Vec3, digits: number, label?: string) => {
  for (const axis of [0, 1, 2] as const) expect(actual[axis], label).toBeCloseTo(expected[axis], digits)
}
const hash = (text: string) =>
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, new TextEncoder().encode(text)))

// A plank held to a post by a hinge at its left end, level, that gravity swings down onto a stop.
const flap = (stops: { readonly min: number; readonly max: number }, extra?: Space.Content) =>
  h.group(
    h.rigidBody
      .type("fixed")
      .name("post")
      .position([0, 0.5, 0])
      .children(h.box.geometry({ width: 0.2, height: 1.2, depth: 0.2 })),
    h.rigidBody
      .name("plank")
      .position([0.6, 1, 0])
      .children(
        h.box.geometry({ width: 1.2, height: 0.05, depth: 0.3 }),
        h.joint.hinge({ to: "post", anchor: [-0.6, 0, 0], axis: [0, 0, 1], ...stops }),
      ),
    extra,
  )

layer(Layer.mergeAll(Physics.layer, services, Digest.layerWebCrypto))("Joints", (it) => {
  it.effect("drives a crank, a rod and a piston as the crank and slider formula says", () =>
    Effect.gen(function* () {
      for (const each of [sizes, { radius: 0.3, length: 2.2, speed: 120 }, { radius: 0.8, length: 1.2, speed: 60 }]) {
        const made = yield* run(each)
        const piston = yield* Physics.follow(made, "piston")
        const slide = yield* Physics.joint(made, "piston", "slide")
        const pin = yield* Physics.joint(made, "pin", "hinge")
        for (const age of [0, 0.4, 1, 1.7, 2.5, 3.3, 4]) {
          const label = `${each.radius}/${each.length} at ${age} s`
          expect(piston(now(age)).position[0], label).toBeCloseTo(pistonAt(each, each.speed * age), 3)
          expect(piston(now(age)).position[1], label).toBeCloseTo(0, 4)
          const state = slide.at(now(age))
          expect(state.travel, label).toBeCloseTo(pistonAt(each, each.speed * age) - each.radius - each.length, 3)
          // Every joint holds: its two sides stay within a few hundred-thousandths of each other.
          expect(state.gap, label).toBeLessThan(1e-4)
          expect(pin.at(now(age)).gap, label).toBeLessThan(1e-3)
          // The pin is on the crank's end, where the rod's anchor is, in front of it.
          const turn = (each.speed * age * Math.PI) / 180
          expectNear(
            pin.at(now(age)).position,
            [each.radius * Math.cos(turn), each.radius * Math.sin(turn), 0.2],
            3,
            label,
          )
        }
        // The joined parts never touch each other, and the piston reached the back stop once a turn,
        // as the crank comes round to it: within the stop's reach a little before the dead center.
        expect(made.contacts).toEqual([])
        const back = slide.stops.filter((stop) => stop.end === "min")
        const turn = 360 / each.speed
        const centers = Array.from({ length: Math.floor(4 / turn + 0.5) }, (_, i) => turn / 2 + i * turn)
        expect(back).toHaveLength(centers.length)
        for (const [i, stop] of back.entries()) {
          expect(seconds(stop.at)).toBeGreaterThan((centers[i] ?? 0) - 0.12)
          expect(seconds(stop.at)).toBeLessThanOrEqual(centers[i] ?? 0)
        }
      }
    }),
  )

  it.effect("reads the hinge angle round the axis it was given, wrapped to a half turn either way", () =>
    Effect.gen(function* () {
      const made = yield* run(sizes)
      const pin = yield* Physics.joint(made, "pin", "hinge")
      const crank = yield* Physics.follow(made, "crank")
      const rod = yield* Physics.follow(made, "rod")
      for (const age of [0.3, 1.1, 2.6, 3.9]) {
        const state = pin.at(now(age))
        // The rod's turn less the crank's, round z, is the angle at the pin.
        const relative = rod(now(age)).rotation[2] - crank(now(age)).rotation[2]
        const wrapped = 180 - ((((180 - relative) % 360) + 360) % 360)
        expect(state.angle).toBeCloseTo(wrapped, 2)
        expect(state.angle).toBeGreaterThan(-180)
        expect(state.angle).toBeLessThanOrEqual(180)
      }
    }),
  )

  it.effect("holds a moved, turned and scaled mechanism the same in its group's units", () =>
    Effect.gen(function* () {
      const plain = yield* run(sizes)
      const group = { position: [3, -1, 2], rotation: [25, -40, 70], scale: 2 } as const
      const moved = yield* Physics.simulate({
        scene: h.group.position(group.position).rotation(group.rotation).scale(group.scale).children(mechanism(sizes)),
        length: "4 seconds",
        gravity: [0, 0, 0],
      })
      const slides = yield* Effect.forEach([plain, moved], (made) => Physics.joint(made, "piston", "slide"))
      const pins = yield* Effect.forEach([plain, moved], (made) => Physics.joint(made, "pin", "hinge"))
      const pistons = yield* Effect.forEach([plain, moved], (made) => Physics.follow(made, "piston"))
      for (const age of [0.5, 1.5, 3]) {
        const [a, b] = slides.map((read) => read.at(now(age)).travel)
        expect(b).toBeCloseTo(a ?? Number.NaN, 3)
        const [p, q] = pins.map((read) => read.at(now(age)).angle)
        expect(q).toBeCloseTo(p ?? Number.NaN, 1)
        // The piston is where the group puts the plain one's place.
        const [local, world] = pistons.map((read) => read(now(age)).position)
        expectNear(world ?? [0, 0, 0], placeIn(group, local ?? [0, 0, 0]), 2)
      }
      const [before, after] = slides.map((read) => read.stops.map((stop) => [seconds(stop.at), stop.end, stop.speed]))
      expect(after).toHaveLength(before?.length ?? -1)
      for (const [i, [time, end, speed]] of (before ?? []).entries()) {
        expect(after?.[i]?.[1]).toBe(end)
        expect(Number(after?.[i]?.[0])).toBeCloseTo(Number(time), 1)
        // In the group's units, the piston comes in at the same speed.
        expect(Number(after?.[i]?.[2])).toBeCloseTo(Number(speed), 1)
      }
    }),
  )

  it.effect("swings a plank onto the stop it was given and says when and how fast it got there", () =>
    Effect.gen(function* () {
      for (const min of [-60, -30, -90]) {
        const made = yield* Physics.simulate({ scene: flap({ min, max: 0 }), length: "3 seconds" })
        const plank = yield* Physics.joint(made, "plank", "hinge")
        const end = plank.at(now(3, "3 seconds"))
        expect(end.angle, `min ${min}`).toBeCloseTo(min, 1)
        expect(end.gap).toBeLessThan(1e-4)
        // It started on its max stop and reached the min one, coming in fast.
        const [stop, ...rest] = plank.stops
        expect(stop).toMatchObject({ end: "min" })
        expect(stop?.speed).toBeGreaterThan(100)
        expect(rest.every((later) => later.end === "min")).toBe(true)
        // The plank overlaps the post it's hinged to, and they never touch.
        expect(made.contacts).toEqual([])
        // The angle just before the stop moment is still above it.
        const reached = plank.at(
          Video.makeNow({ age: seconds(stop?.at ?? Moment.zero) - 0.05, fps: 30, length: "3 seconds" }),
        )
        expect(reached.angle).toBeGreaterThan(min)
      }
    }),
  )

  it.effect("opens a joint from where its body is placed at rest, and counts its stops from there", () =>
    Effect.gen(function* () {
      // The same plank placed level, then opened 30° down by its hinge, with stops from level.
      const ajar = h.group(
        h.rigidBody
          .type("fixed")
          .name("post")
          .position([0, 0.5, 0])
          .children(h.box.geometry({ width: 0.2, height: 1.2, depth: 0.2 })),
        h.rigidBody
          .name("plank")
          .position([0.6, 1, 0])
          .children(
            h.box.geometry({ width: 1.2, height: 0.05, depth: 0.3 }),
            h.joint.hinge({ to: "post", anchor: [-0.6, 0, 0], axis: [0, 0, 1], angle: -30, min: -60, max: 0 }),
          ),
        // A tag welded to the plank's end goes with it, and a drawer pulled out 0.3 on its rail.
        h.rigidBody
          .name("tag")
          .position([1.25, 1, 0])
          .children(h.box.geometry({ width: 0.1, height: 0.1, depth: 0.1 }), h.joint.weld({ to: "plank" })),
        h.rigidBody
          .type("fixed")
          .name("rail")
          .position([3, 0.5, 0])
          .children(h.box.geometry({ width: 1, height: 0.1, depth: 0.4 })),
        h.rigidBody
          .name("drawer")
          .position([3, 0.65, 0])
          .children(
            h.box.geometry({ width: 0.5, height: 0.2, depth: 0.4 }),
            h.joint.slide({ to: "rail", axis: [1, 0, 0], travel: 0.3, min: 0, max: 0.4 }),
          ),
      )
      const made = yield* Physics.simulate({ scene: ajar, length: "2 seconds" })
      const plank = yield* Physics.joint(made, "plank", "hinge")
      const drawer = yield* Physics.joint(made, "drawer", "slide")
      const [plankAt, tagAt, drawerAt] = yield* Effect.forEach(["plank", "tag", "drawer"], (name) =>
        Physics.follow(made, name),
      )
      const start = now(0, "2 seconds")
      expect(plank.at(start).angle).toBeCloseTo(-30, 3)
      expectNear(
        plankAt?.(start).position ?? [0, 0, 0],
        [0.6 * Math.cos(-Math.PI / 6), 1 + 0.6 * Math.sin(-Math.PI / 6), 0],
        4,
      )
      expect(plankAt?.(start).rotation[2]).toBeCloseTo(-30, 3)
      // What's welded to it was carried along, so the weld holds from the start.
      expectNear(
        tagAt?.(start).position ?? [0, 0, 0],
        [1.25 * Math.cos(-Math.PI / 6), 1 + 1.25 * Math.sin(-Math.PI / 6), 0],
        4,
      )
      expect((yield* Physics.joint(made, "tag", "weld")).at(start).gap).toBeLessThan(1e-6)
      expect(drawer.at(start).travel).toBeCloseTo(0.3, 4)
      expect(drawerAt?.(start).position[0]).toBeCloseTo(3.3, 4)
      // It falls the rest of the way onto its stop, -60 from level.
      expect(plank.at(now(2, "2 seconds")).angle).toBeCloseTo(-60, 1)
      expect(plank.stops.map((stop) => stop.end)).toEqual(["min"])

      // A start can't move what the film places, nor pull a loop of joints apart.
      const stuck = yield* Effect.flip(
        Physics.simulate({
          length: "1 second",
          scene: h.group(
            h.rigidBody.type("fixed").name("wall").children(h.box),
            h.rigidBody
              .type("fixed")
              .name("bracket")
              .position([2, 0, 0])
              .children(h.box, h.joint.hinge({ to: "wall", axis: [0, 0, 1], angle: 20 })),
          ),
        }),
      )
      expect(stuck).toMatchObject({ _tag: "JointError", joint: "bracket" })
      expect(stuck.message).toContain("would move bracket, which doesn't fall but is placed")
      const loop = yield* Effect.flip(
        Physics.simulate({
          length: "1 second",
          bodies: {
            a: { kind: "dynamic", shape: { kind: "box" } },
            b: { kind: "dynamic", shape: { kind: "box" }, position: [1, 0, 0] },
          },
          joints: {
            open: { kind: "hinge", body: { body: "b" }, to: { body: "a" }, axis: [0, 0, 1], angle: 10 },
            back: { kind: "ball", body: { body: "b" }, to: { body: "a" } },
          },
        }),
      )
      expect(loop).toMatchObject({ _tag: "JointError", joint: "open" })
      expect(loop.message).toContain("loop of joints")
    }),
  )

  it.effect("still lets joined bodies hit what they aren't joined to", () =>
    Effect.gen(function* () {
      const block = h.rigidBody
        .type("fixed")
        .name("block")
        .position([1, 0.25, 0])
        .children(h.box.geometry({ width: 0.4, height: 0.5, depth: 0.4 }))
      const made = yield* Physics.simulate({ scene: flap({ min: -90, max: 0 }, block), length: "2 seconds" })
      expect(made.contacts.map(({ between: [a, b] }) => [a.body, b.body])).toContainEqual(["plank", "block"])
      expect(made.contacts.some(({ between }) => between.every((part) => part.body !== "block"))).toBe(false)
      const plank = yield* Physics.joint(made, "plank", "hinge")
      // It came to rest on the block, short of its stop.
      expect(plank.at(now(2, "2 seconds")).angle).toBeGreaterThan(-80)
      expect(plank.stops.filter((stop) => stop.end === "min")).toEqual([])
    }),
  )

  it.effect("keeps a weld named __proto__ explicitly or after its body", () =>
    Effect.gen(function* () {
      for (const name of ["sign", "__proto__"]) {
        const weld = name === "sign" ? h.joint.weld({ name: "__proto__" }) : h.joint.weld({})
        const made = yield* Physics.simulate({
          length: "1 second",
          scene: h.rigidBody.name(name).position([0, 1, 0]).children(h.box, weld),
        })
        const joint = yield* Physics.joint(made, "__proto__", "weld")
        const sign = yield* Physics.follow(made, name)
        const end = now(1, "1 second")
        expect(joint.at(end).gap).toBeLessThan(1e-3)
        expect(sign(end).position[1]).toBeCloseTo(1, 3)
      }
    }),
  )

  it.effect("swings a ball joint pendulum with the period its length gives, and welds hold", () =>
    Effect.gen(function* () {
      // A bob a unit below the pivot at (0, 2, 0), let go 5° out: its anchor is the pivot, said from the bob.
      const swing = 1
      const out = [Math.sin((5 * Math.PI) / 180), -Math.cos((5 * Math.PI) / 180)] as const
      const made = yield* Physics.simulate({
        length: "6 seconds",
        rate: 240,
        scene: h.group(
          h.rigidBody
            .name("bob")
            .position([swing * out[0], 2 + swing * out[1], 0])
            .children(
              h.sphere.geometry({ radius: 0.05 }),
              h.joint.ball({ name: "string", anchor: [-swing * out[0], -swing * out[1], 0] }),
            ),
          h.rigidBody
            .name("cart")
            .position([3, 2, 0])
            .spin([0, 0, 40])
            .children(h.box.geometry({ width: 0.4, height: 0.2, depth: 0.2 })),
          h.rigidBody
            .name("load")
            .position([3, 1.7, 0])
            .rotation([0, 0, 20])
            .children(h.box.geometry({ width: 0.2, height: 0.2, depth: 0.2 }), h.joint.weld({ to: "cart" })),
          h.rigidBody
            .name("sign")
            .position([-3, 1, 0])
            .children(h.box.geometry({ width: 0.5, height: 0.3, depth: 0.05 }), h.joint.weld({ name: "nail" })),
        ),
      })
      const bob = yield* Physics.follow(made, "bob")
      const at = (age: number) => bob(now(age, "6 seconds")).position
      // Where it crosses the middle going right: the period is the time between two such.
      const crossings: Array<number> = []
      for (let step = 1; step <= 6 * 240; step++) {
        const [before, after] = [at((step - 1) / 240)[0], at(step / 240)[0]]
        if (before < 0 && after >= 0) crossings.push(step / 240)
      }
      const period = 2 * Math.PI * Math.sqrt((swing ** 2 + 0.4 * 0.05 ** 2) / (9.81 * swing))
      expect(crossings.length).toBeGreaterThan(2)
      for (const [i, time] of crossings.slice(1).entries()) {
        expect(time - (crossings[i] ?? 0)).toBeCloseTo(period, 1)
      }
      const string = yield* Physics.joint(made, "string", "ball")
      for (const age of [0, 1.3, 4.8]) {
        expect(Math.hypot(at(age)[0], at(age)[1] - 2)).toBeCloseTo(swing, 3)
        // Held to the world where it started: its anchor stays on the pivot.
        expectNear(string.at(now(age, "6 seconds")).position, [0, 2, 0], 3)
      }
      // The load turns and falls with the cart as one, and the nailed sign doesn't fall.
      const [cart, load, sign] = yield* Effect.forEach(["cart", "load", "sign"], (name) => Physics.follow(made, name))
      const weld = yield* Physics.joint(made, "load", "weld")
      const nail = yield* Physics.joint(made, "nail", "weld")
      for (const age of [1, 3, 6]) {
        const t = now(age, "6 seconds")
        expect(weld.at(t).gap).toBeLessThan(1e-3)
        expect(load?.(t).rotation[2] ?? 0).toBeCloseTo((cart?.(t).rotation[2] ?? 0) + 20, 0)
        expect(sign?.(t).position[1]).toBeCloseTo(1, 2)
        expect(nail.at(t).gap).toBeLessThan(1e-3)
      }
      expect((cart?.(now(6, "6 seconds")).position[1] ?? 0) < 0).toBe(true)
    }),
  )

  it.effect("distinguishes a list member from a body named like its label", () =>
    Effect.gen(function* () {
      const box = { kind: "dynamic", shape: { kind: "box" } } as const
      const made = yield* Physics.simulate({
        length: "1 second",
        bodies: { chain: [{ ...box, position: [0, 2, 0] }], "chain[0]": { ...box, position: [3, 2, 0] } },
        joints: { pin: { kind: "weld", body: { body: "chain", index: 0 } } },
      })
      const end = Physics.at(made, now(1, "1 second"))
      expect(end.chain[0]?.position[1]).toBeCloseTo(2, 3)
      expect(end["chain[0]"].position[1]).toBeLessThan(0)
    }),
  )

  it.effect("joins bodies of a world given as data, by their names and places in a list", () =>
    Effect.gen(function* () {
      const link = { kind: "dynamic", shape: { kind: "box", width: 0.5, height: 0.1, depth: 0.1 } } as const
      const made = yield* Physics.simulate({
        length: "2 seconds",
        bodies: {
          chain: Array.from({ length: 4 }, (_, i) => ({ ...link, position: [0.25 + 0.5 * i, 3, 0] as const })),
        },
        joints: {
          top: { kind: "ball", body: { body: "chain", index: 0 }, anchor: [-0.25, 0, 0] },
          ...Object.fromEntries(
            [1, 2, 3].map((i) => [
              `link-${i}`,
              {
                kind: "hinge",
                body: { body: "chain", index: i },
                to: { body: "chain", index: i - 1 },
                anchor: [-0.25, 0, 0],
                axis: [0, 0, 1],
              } as const,
            ]),
          ),
        },
      })
      const end = Physics.at(made, now(2, "2 seconds"))
      // Hanging from its top, the chain's end is below the pin, about its length down.
      expect(end.chain[0]?.position[1]).toBeLessThan(3)
      expect(end.chain[3]?.position[1]).toBeLessThan(1.5)
      const top = yield* Physics.joint(made, "top", "ball")
      expect(top.at(now(2, "2 seconds")).gap).toBeLessThan(1e-3)
      expect(made.contacts).toEqual([])
      expect(Option.isNone(made.settled)).toBe(true)
    }),
  )

  it.effect("reads the same alone, after other moments, in parallel, shuffled and in another process", () =>
    Effect.gen(function* () {
      const frames = Array.from({ length: 121 }, (_, frame) => frame)
      const alone = JSON.stringify(yield* readings(yield* run(sizes), [97]))

      const seeking = yield* run(sizes)
      yield* readings(seeking, [120, 3, 64])
      expect(JSON.stringify(yield* readings(seeking, [97]))).toBe(alone)

      // Every frame, in order, then in an order shuffled by a seed: each frame reads the same.
      const sequence = yield* run(sizes)
      const inOrder = yield* readings(sequence, frames)
      const shuffled = [...frames].sort((a, b) => Animation.random(9, a) - Animation.random(9, b))
      const outOfOrder = yield* readings(sequence, shuffled)
      const byFrame = (read: ReadonlyArray<ReadonlyArray<unknown>>) =>
        JSON.stringify([...read].sort((a, b) => Number(a[0]) - Number(b[0])))
      expect(byFrame(outOfOrder)).toBe(byFrame(inOrder))
      expect(JSON.stringify(inOrder.filter(([frame]) => frame === 97))).toBe(alone)

      // Four simulations at once, each its own.
      const parallel = yield* Effect.all(
        Array.from({ length: 4 }, () => Effect.flatMap(run(sizes), (made) => readings(made, [97]))),
        { concurrency: "unbounded" },
      )
      expect(new Set(parallel.map((read) => JSON.stringify(read)))).toEqual(new Set([alone]))

      // And in a process of its own.
      const here = yield* hash(JSON.stringify([inOrder, (yield* Physics.joint(sequence, "piston", "slide")).stops]))
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const there = yield* spawner.string(
        ChildProcess.make("bun", [new URL("./fixtures/mechanism-records.ts", import.meta.url).pathname]),
      )
      expect(there.trim()).toBe(here)
    }),
  )

  it.effect("says which joint it couldn't make, and why", () =>
    Effect.gen(function* () {
      const fails = (scene: Space.Content) => Effect.flip(Physics.simulate({ scene, length: "1 second" }))
      const post = h.rigidBody.type("fixed").name("post").children(h.box)
      const plank = h.rigidBody.name("plank").position([1, 0, 0])
      const plain = h.box.geometry({ width: 1, height: 0.1, depth: 0.1 })
      const cases: ReadonlyArray<readonly [Space.Content, string, string]> = [
        [
          h.group(post, plank.children(plain, h.joint.hinge({ to: "pots", axis: [0, 0, 1] }))),
          "plank",
          "choose post, plank",
        ],
        [h.group(post, plank.children(plain, h.joint.ball({ to: "plank" }))), "plank", "to itself"],
        [
          h.group(post, plank.children(plain, h.joint.slide({ to: "post", axis: [0, 0, 0] }))),
          "plank",
          "axis has no length",
        ],
        [
          h.group(post, plank.children(plain, h.joint.hinge({ to: "post", axis: [0, 0, 1], min: 10, max: 90 }))),
          "plank",
          "outside its stops [10, 90]: give an angle between them",
        ],
        [
          h.group(post, plank.children(plain, h.joint.hinge({ to: "post", axis: [0, 0, 1], min: -200, max: 0 }))),
          "plank",
          "past a half turn",
        ],
        [
          h.group(post, plank.children(plain, h.joint.slide({ to: "post", axis: [1, 0, 0], min: 1, max: -1 }))),
          "plank",
          "above its max",
        ],
        [
          h.group(post, plank.children(plain, h.joint.weld({ to: "post" }), h.joint.ball({ to: "post" }))),
          "plank",
          "Two joints are called",
        ],
        // @ts-expect-error a group doesn't hold joints, and Physics says so to a film that isn't typed
        [h.group(post, h.group.children(h.joint.weld({ name: "loose" }))), "loose", "directly in the h.rigidBody"],
      ]
      for (const [scene, joint, reason] of cases) {
        const error = yield* fails(scene)
        expect(error, reason).toMatchObject({ _tag: "JointError", joint })
        expect(error.message, reason).toContain(reason)
      }
      const made = yield* Physics.simulate({ scene: flap({ min: -60, max: 0 }), length: "1 second" })
      const missing = yield* Effect.flip(Physics.joint(made, "plnak", "hinge"))
      expect(missing).toMatchObject({ _tag: "UnknownJoint", available: ["plank"] })
      expect(missing.message).toContain("Choose plank")
      const other = yield* Effect.flip(Physics.joint(made, "plank", "slide"))
      expect(other).toMatchObject({ _tag: "UnknownJoint", found: "hinge", available: [] })
      expect(other.message).toContain(`"plank" is a hinge, not a slide`)
    }),
  )
})

test("types a joint by its kind and keeps it inside the body that holds it", () => {
  // @ts-expect-error a hinge turns round an axis
  h.joint.hinge({ to: "post" })
  // @ts-expect-error a ball turns any way, with no axis
  h.joint.ball({ to: "post", axis: [0, 0, 1] })
  // @ts-expect-error stops come in pairs
  h.joint.slide({ axis: [1, 0, 0], min: 0 })
  // @ts-expect-error a group doesn't hold joints: a body does
  h.group(h.joint.weld())
  // @ts-expect-error h.joint isn't a joint until it says which
  h.rigidBody.children(h.box, h.joint)
  // @ts-expect-error a world doesn't hold joints
  h.world.camera({ position: [0, 0, 5] }).children(h.joint.ball())
  expect(h.rigidBody.children(h.box, h.joint.weld(), [h.joint.ball({ name: "b" })])).toBeDefined()

  const bodies = {
    a: { kind: "dynamic", shape: { kind: "sphere" } },
    b: { kind: "fixed", shape: { kind: "box" } },
  } as const
  const world = {
    length: "1 second",
    bodies,
    joints: { hold: { kind: "hinge", body: { body: "a" }, to: { body: "b" }, axis: [0, 0, 1] } },
  } as const
  const typo = { length: "1 second", bodies, joints: { hold: { kind: "ball", body: { body: "c" } } } } as const
  // @ts-expect-error a joint names a body of the world
  expect(Physics.simulate(typo)).toBeDefined()
  expect(
    Effect.gen(function* () {
      const made = yield* Physics.simulate(world)
      const hold = yield* Physics.joint(made, "hold", "hinge")
      const angle: number = hold.at(now(0)).angle
      // @ts-expect-error a hinge turns, it doesn't run
      expect(hold.at(now(0)).travel).toBeUndefined()
      const ball = yield* Physics.joint(made, "hold", "ball")
      // @ts-expect-error a ball has no stops
      expect(ball.stops).toBeUndefined()
      // @ts-expect-error a joint is a hinge, a slide, a ball or a weld
      yield* Physics.joint(made, "hold", "slider")
      return [angle, hold.stops.length, ball.at(now(0)).gap]
    }),
  ).toBeDefined()
})
