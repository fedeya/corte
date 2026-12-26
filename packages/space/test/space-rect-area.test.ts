import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Space, Video, VideoUI } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"
import { fromLinear, toLinear } from "../../runtime/src/color.ts"
import * as Inspect from "../../core/src/layout/inspect.ts"
import * as Metrics from "../../core/src/text/metrics.ts"

// Rectangle lights, drawn and measured against the light a rectangle sends, added up point by point
// over its face: a white card under a panel, seen square on, each pixel's color the radiance its
// point sends the eye.

type Vec = readonly [number, number, number]
const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const times = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec) => times(a, 1 / Math.hypot(...a))

/** A finish as scene.wgsl shades it: matte, or glossy at `roughness` with `f0` straight on. */
type Finish = { readonly albedo: number } & (
  | { readonly roughness?: never }
  | { readonly roughness: number; readonly f0: number }
)

/** Space's glossy reflection times the cosine toward the light, as scene.wgsl's GGX has it. */
const glossy = (roughness: number, f0: number, n: Vec, v: Vec, l: Vec) => {
  const nl = dot(n, l)
  const nv = Math.max(dot(n, v), 1e-4)
  if (nl <= 0) return 0
  const h = unit(add(v, l))
  const nh = Math.max(dot(n, h), 0)
  const alpha = Math.max(roughness * roughness, 0.002)
  const a2 = alpha * alpha
  const d = nh * nh * (a2 - 1) + 1
  const k = ((roughness + 1) * (roughness + 1)) / 8
  const g = (nv / (nv * (1 - k) + k)) * (nl / (nl * (1 - k) + k))
  const fresnel = f0 + (1 - f0) * Math.pow(1 - Math.min(Math.max(dot(h, v), 0), 1), 5)
  return ((a2 / (Math.PI * d * d)) * g * fresnel) / (4 * nv)
}

/** A panel as the renderer sends it: its middle, half sides, and the radiance of its face. */
interface Panel {
  readonly center: Vec
  readonly right: Vec
  readonly top: Vec
  readonly radiance: number
}

// Its middle and half sides, its face toward its target.
const sidesOf = (light: Space.RectAreaLight) => {
  const z = unit(sub(light.target ?? [0, 0, 0], light.position))
  const x = unit(cross(light.up ?? [0, 1, 0], z))
  return { center: light.position, right: times(x, light.width / 2), top: times(cross(z, x), light.height / 2) }
}

/** The share of all round a white card at the light's target, facing its middle, gets from its face. */
const covered = (light: Space.RectAreaLight) => {
  const target = light.target ?? [0, 0, 0]
  const facing = unit(sub(light.position, target))
  return reference({ ...sidesOf(light), radiance: 1 }, target, facing, facing, { albedo: 1 }, 400)
}

/** The panel as the renderer sends it: `intensity` is how bright it lights its target. */
const panelOf = (light: Space.RectAreaLight): Panel => ({
  ...sidesOf(light),
  radiance: (light.intensity ?? 1) / covered(light),
})

/** The radiance a point `p` facing `n` sends toward `v`, summed over `steps`² points of the panel. */
const reference = (
  panel: Panel,
  p: Vec,
  n: Vec,
  v: Vec,
  finish: Finish,
  steps = 400,
  visible = (_point: Vec) => true,
) => {
  const face = unit(cross(panel.right, panel.top))
  const area = 4 * Math.hypot(...cross(panel.right, panel.top))
  if (dot(sub(p, panel.center), face) <= 0) return 0
  let sum = 0
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const s = add(
        panel.center,
        add(times(panel.right, (2 * (i + 0.5)) / steps - 1), times(panel.top, (2 * (j + 0.5)) / steps - 1)),
      )
      if (!visible(s)) continue
      const w = sub(s, p)
      const r2 = dot(w, w)
      const l = times(w, 1 / Math.sqrt(r2))
      const emitted = -dot(l, face)
      const received = dot(n, l)
      if (emitted <= 0 || received <= 0) continue
      const solid = (emitted * area) / (steps * steps * r2)
      const matte = (finish.albedo / Math.PI) * received
      const shine = finish.roughness === undefined ? 0 : glossy(finish.roughness, finish.f0, n, v, l)
      sum += (matte + shine) * solid
    }
  }
  return panel.radiance * sum
}

const World = spaceSource("Rectangle lights", { meshes: { card: Space.plane({ width: 8, height: 8 }) }, textures: {} })
const SIDE = 40
const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }
// The point of the card a pixel shows, and the 8-bit level its radiance shows as.
const pointAt = (x: number, y: number): Vec => [((x + 0.5) / SIDE) * 4 - 2, 2 - ((y + 0.5) / SIDE) * 4, 0]
const level = (radiance: number) => Math.round(255 * fromLinear(Math.min(Math.max(radiance, 0), 1)))

// No sun and a black sky, so shiny things reflect nothing but the panels.
const dark: Space.Light = { direction: [0, 1, 0], color: "#000000", ambient: 0, sky: "#000000" }

const drawn = (world: Omit<Space.World, "camera">) =>
  Effect.gen(function* () {
    const canvas = { width: SIDE, height: SIDE, rgba: new Uint8Array(SIDE * SIDE * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, { camera, light: dark, ...world })
    return { rgba: canvas.rgba, red: (x: number, y: number) => canvas.rgba[(y * SIDE + x) * 4] ?? 0 }
  })

const card = (material: Space.Material | undefined, color = "#FFFFFF"): Space.Thing => ({
  mesh: "card",
  color,
  ...(material === undefined ? {} : { material }),
})

// Each pixel of a grid across the card against the reference, within `tolerance` 8-bit levels where
// the reference shows between `low` and `high`; and how many pixels were compared.
const compare = (
  red: (x: number, y: number) => number,
  light: Space.RectAreaLight,
  finish: Finish,
  tolerance: number,
  step = 6,
) => {
  const panel = panelOf(light)
  let compared = 0
  for (let y = 2; y < SIDE; y += step) {
    for (let x = 2; x < SIDE; x += step) {
      const expected = reference(panel, pointAt(x, y), [0, 0, 1], [0, 0, 1], finish, 160)
      if (expected < 0.01 || expected > 0.95) continue
      expect(Math.abs(red(x, y) - level(expected)), `pixel ${x}, ${y}: ${expected}`).toBeLessThanOrEqual(tolerance)
      compared++
    }
  }
  return compared
}

// A panel by how bright its face is, `radiance`, given as the `intensity` that makes it so.
const panel = ({ radiance = 1, ...fields }: Partial<Space.RectAreaLight> & { readonly radiance?: number }) => {
  const light: Space.RectAreaLight = {
    kind: "rectArea",
    position: [0, 0, 1],
    target: [0, 0, 0],
    width: 1,
    height: 1,
    color: "#FFFFFF",
    shadow: false,
    ...fields,
  }
  return { ...light, intensity: radiance * covered(light) }
}

it.effect.skipIf(!spaceReady)(
  "lights a white card at its target as bright as its intensity, whatever its size or distance",
  () =>
    Effect.gen(function* () {
      for (const [side, distance] of [
        [0.5, 1],
        [2, 1],
        [1, 3],
        [3, 0.5],
      ] as const) {
        const light: Space.RectAreaLight = {
          kind: "rectArea",
          position: [0, 0, distance],
          shadow: false,
          width: side,
          height: side,
          color: "#FFFFFF",
          intensity: 0.5,
        }
        const { red } = yield* drawn({ lights: [light], things: [card(undefined)] })
        // The two pixels either side of the target, each a twentieth of a unit off it.
        for (const x of [19, 20]) {
          expect(Math.abs(red(x, 20) - level(0.5)), `${side} at ${distance}`).toBeLessThanOrEqual(2)
        }
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lights a matte card as the light of every point of its face adds up", () =>
  Effect.gen(function* () {
    const dark = yield* drawn({ things: [card(undefined)] })
    expect(dark.red(20, 20)).toBe(0)
    // Near and far, small and big, square on and tilted, each against the sum over its face.
    const cases = [
      panel({ radiance: 2 }),
      panel({ position: [0, 0, 2.5], width: 2, height: 2, radiance: 4 }),
      panel({ position: [-1, 0.5, 0.6], target: [0.5, 0, 0], width: 1.6, height: 0.4, radiance: 3 }),
      panel({ position: [0.5, -0.5, 1.5], target: [0, 0, 0], up: [1, 0, 0], width: 2, height: 0.3, radiance: 6 }),
    ]
    for (const light of cases) {
      const { red } = yield* drawn({ lights: [light], things: [card(undefined)] })
      expect(compare(red, light, { albedo: 1 }, 2)).toBeGreaterThan(20)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shines in glossy things by their roughness, as the reference's GGX does", () =>
  Effect.gen(function* () {
    // A white metal reflects with its own color, all of it: nothing matte to hide the highlight.
    for (const roughness of [0.15, 0.4, 0.8]) {
      const light = panel({ position: [0.4, 0.2, 1.2], width: 1.2, height: 0.6, radiance: 0.6 })
      const { red } = yield* drawn({ lights: [light], things: [card({ roughness, metalness: 1 })] })
      expect(compare(red, light, { albedo: 0, roughness, f0: 1 }, 4, 2), `roughness ${roughness}`).toBeGreaterThan(20)
    }
    // A black dielectric shows only its Fresnel glint: 4% square on, more toward the edge.
    const light = panel({ position: [0, 0, 0.8], width: 2, height: 2, radiance: 12 })
    const { red } = yield* drawn({ lights: [light], things: [card({ roughness: 0.3 }, "#000000")] })
    expect(compare(red, light, { albedo: 0, roughness: 0.3, f0: 0.04 }, 4, 3)).toBeGreaterThan(20)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "keeps a glossy highlight seen at a slant near the reference: close at 30°, looser at 60°",
  () =>
    Effect.gen(function* () {
      // An orthographic camera tilted `degrees` from the card's normal, toward -y, and the panel where
      // the card's middle mirrors it.
      for (const [degrees, mean, worst] of [
        [30, 1, 2],
        [60, 4, 10],
      ] as const) {
        const turn = (degrees * Math.PI) / 180
        const eye: Vec = [0, -5 * Math.sin(turn), 5 * Math.cos(turn)]
        const forward = unit(sub([0, 0, 0], eye))
        const right = unit(cross(forward, [0, 1, 0]))
        const up = cross(right, forward)
        const at = (x: number, y: number): Vec => {
          const start = add(eye, add(times(right, ((x + 0.5) / SIDE) * 4 - 2), times(up, 2 - ((y + 0.5) / SIDE) * 4)))
          return add(start, times(forward, -start[2] / forward[2]))
        }
        for (const roughness of [0.1, 0.3, 0.6]) {
          const light = panel({
            position: [0, 1.4 * Math.sin(turn), 1.4 * Math.cos(turn)],
            width: 1,
            height: 0.5,
            radiance: 0.5,
          })
          const canvas = { width: SIDE, height: SIDE, rgba: new Uint8Array(SIDE * SIDE * 4) }
          yield* (yield* World[PrepareId]).fill(canvas, {
            camera: { position: eye, target: [0, 0, 0], projection: { kind: "orthographic", height: 4 } },
            light: dark,
            lights: [light],
            things: [card({ roughness, metalness: 1 })],
          })
          const emitter = panelOf(light)
          const differences: Array<number> = []
          for (let y = 1; y < SIDE; y += 2) {
            for (let x = 1; x < SIDE; x += 2) {
              const expected = reference(
                emitter,
                at(x, y),
                [0, 0, 1],
                times(forward, -1),
                { albedo: 0, roughness, f0: 1 },
                160,
              )
              if (expected < 0.02 || expected > 0.95) continue
              differences.push(Math.abs((canvas.rgba[(y * SIDE + x) * 4] ?? 0) - level(expected)))
            }
          }
          const label = `${degrees}°, roughness ${roughness}`
          expect(differences.length, label).toBeGreaterThan(10)
          expect(differences.reduce((sum, d) => sum + d, 0) / differences.length, label).toBeLessThanOrEqual(mean)
          expect(Math.max(...differences), label).toBeLessThanOrEqual(worst)
        }
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lights more when nearer or bigger, less when turned away, none from behind", () =>
  Effect.gen(function* () {
    const at = (light: Space.RectAreaLight) =>
      drawn({ lights: [light], things: [card(undefined)] }).pipe(Effect.map(({ red }) => red(20, 20)))
    const near = yield* at(panel({ position: [0, 0, 1], radiance: 2 }))
    const far = yield* at(panel({ position: [0, 0, 2], radiance: 2 }))
    const big = yield* at(panel({ position: [0, 0, 2], width: 2, height: 2, radiance: 2 }))
    const tilted = yield* at(panel({ position: [0, 0, 2], target: [0, 3, 0], radiance: 2 }))
    expect(near).toBeGreaterThan(far)
    expect(big).toBeGreaterThan(far)
    expect(tilted).toBeLessThan(far)
    // Facing away, the card is behind its face.
    expect(yield* at(panel({ position: [0, 0, 1], target: [0, 0, 2], radiance: 50 }))).toBe(0)
    // A long panel lights farther along its length than across it.
    const strip = (up: Vec) =>
      drawn({
        lights: [panel({ position: [0, 0, 0.5], width: 0.2, height: 3, up, radiance: 3 })],
        things: [card(undefined)],
      })
    const upright = yield* strip([0, 1, 0])
    const lying = yield* strip([1, 0, 0])
    expect(upright.red(20, 6)).toBeGreaterThan(upright.red(6, 20))
    expect(lying.red(6, 20)).toBeGreaterThan(lying.red(20, 6))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shapes a smooth surface's highlight as the panel and widens it with roughness", () =>
  Effect.gen(function* () {
    const across = (roughness: number, up: Vec) =>
      Effect.gen(function* () {
        const light = panel({ position: [0, 0, 1], width: 0.3, height: 1.6, up, radiance: 1 })
        const { red } = yield* drawn({ lights: [light], things: [card({ roughness, metalness: 1 })] })
        // How many pixels of the middle row and column are lit.
        const row = Array.from({ length: SIDE }, (_, x) => red(x, 20)).filter((value) => value > 40).length
        const column = Array.from({ length: SIDE }, (_, y) => red(20, y)).filter((value) => value > 40).length
        return { row, column }
      })
    const upright = yield* across(0.05, [0, 1, 0])
    expect(upright.column).toBeGreaterThan(2 * upright.row)
    const lying = yield* across(0.05, [1, 0, 0])
    expect(lying.row).toBeGreaterThan(2 * lying.column)
    const rough = yield* across(0.5, [0, 1, 0])
    expect(rough.row).toBeGreaterThan(upright.row)
  }).pipe(Effect.provide(services)),
)

// How many pixels show a color, not a grey: their channels more than 12 levels apart.
const colorful = (rgba: Uint8Array) => {
  let parted = 0
  for (let i = 0; i < rgba.length; i += 4) {
    const [r = 0, g = 0, b = 0] = [rgba[i], rgba[i + 1], rgba[i + 2]]
    if (Math.max(r, g, b) - Math.min(r, g, b) > 12) parted++
  }
  return parted
}

it.effect.skipIf(!spaceReady)("shapes its light by a material's layers, as a lamp's", () =>
  Effect.gen(function* () {
    const light = panel({ position: [0, 0, 1], width: 0.5, height: 0.5, radiance: 1 })
    const look = (material: Space.Material) => drawn({ lights: [light], things: [card(material)] })
    const total = (rgba: Uint8Array, channel: number) => {
      let sum = 0
      for (let i = channel; i < rgba.length; i += 4) sum += rgba[i] ?? 0
      return sum
    }
    const metal = { roughness: 0.2, metalness: 1 }
    const plain = yield* look(metal)
    // Layers at nothing are the plain material.
    const none = yield* look({
      ...metal,
      anisotropy: { strength: 0 },
      iridescence: { strength: 0 },
      sheen: { strength: 0 },
    })
    expect(none.rgba).toEqual(plain.rgba)
    // A sheen's fibres send light of their own, on top of what the metal reflects.
    const sheen = yield* look({ ...metal, sheen: {} })
    expect(total(sheen.rgba, 0)).toBeGreaterThan(total(plain.rgba, 0) * 1.02)
    // A film colors a black glaze's highlight: its channels part. (Over a white mirror it can't:
    // the mirror sends back all the film lets through.)
    const glaze = (material: Space.Material) =>
      drawn({ lights: [light], things: [card({ roughness: 0.2, ...material }, "#000000")] })
    expect(colorful((yield* glaze({})).rgba)).toBe(0)
    const film = yield* glaze({ iridescence: { thickness: 380, ior: 1.33 } })
    expect(colorful(film.rgba)).toBeGreaterThan(20)
    // Stretched highlights run along the card's tangent, its texture's u, even seen square on.
    const spread = (red: (x: number, y: number) => number) => ({
      row: Array.from({ length: SIDE }, (_, x) => red(x, SIDE / 2)).filter((value) => value > 40).length,
      column: Array.from({ length: SIDE }, (_, y) => red(SIDE / 2, y)).filter((value) => value > 40).length,
    })
    const round = spread(plain.red)
    expect(Math.abs(round.row - round.column)).toBeLessThanOrEqual(2)
    const along = spread((yield* look({ ...metal, anisotropy: { strength: 0.9 } })).red)
    expect(along.row).toBeGreaterThan(along.column * 1.5)
    const turned = spread((yield* look({ ...metal, anisotropy: { strength: 0.9, rotation: 90 } })).red)
    expect(turned.column).toBeGreaterThan(turned.row * 1.5)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("draws the same pixels each time, and none of its own when dark", () =>
  Effect.gen(function* () {
    const world = {
      lights: [panel({ radiance: 3 }), panel({ position: [1, 1, 1], target: [1, 1, 0], radiance: 2 })],
      things: [card({ roughness: 0.3 })],
    }
    const first = yield* drawn(world)
    const second = yield* drawn(world)
    expect(Buffer.from(second.rgba).equals(Buffer.from(first.rgba))).toBe(true)
    // A panel with no light changes nothing: the world draws as without it.
    const lit = { light: { direction: [0, 0, 1], ambient: 0.2 }, things: [card({ roughness: 0.3 })] } as const
    const without = yield* drawn(lit)
    const off = yield* drawn({ ...lit, lights: [panel({ radiance: 0 })] })
    expect(Buffer.from(off.rgba).equals(Buffer.from(without.rgba))).toBe(true)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows in a fog that scatters in front of its face, and not behind it", () =>
  Effect.gen(function* () {
    const fog = { color: "#000000", near: 0, far: 40, scatter: { strength: 1 } } as const
    const lamp = (target: Vec) => panel({ position: [0, 0, 2], target, width: 2, height: 2, radiance: 4 })
    const ahead = yield* drawn({ fog, lights: [lamp([0, 0, 0])], things: [] })
    const away = yield* drawn({ fog, lights: [lamp([0, 0, 4])], things: [] })
    // The camera looks down -z through the panel: ahead, the air between the panel and the camera
    // is behind its face; the air past it, toward the card, is lit.
    expect(ahead.red(20, 20)).toBeGreaterThan(0)
    expect(away.red(20, 20)).toBeGreaterThan(0)
    const kept = yield* drawn({ fog, lights: [{ ...lamp([0, 0, 0]), scatter: 0 }], things: [] })
    expect(kept.red(20, 20)).toBe(0)
  }).pipe(Effect.provide(services)),
)

const viewport = { width: SIDE, height: SIDE }

it.effect("places, turns and sizes a rectangle light with its group, and tells what it is", () =>
  Effect.gen(function* () {
    const h = Space.tags
    const Room = Video.view({
      name: "Room",
      view: (v) =>
        v.space(
          h.world
            .camera(camera)
            .environment({ light: false })
            .children(
              h.group
                .position([0, 0, 1])
                .rotation([0, 0, 90])
                .scale(2)
                .children(
                  h.rectAreaLight
                    .position([0, 0, 0.5])
                    .target({ local: [0, 0, 0] })
                    .up([0, 1, 0])
                    .style({ width: 0.5, height: 0.25, color: "#FFFFFF", intensity: 3 }),
                ),
              h.rectAreaLight
                .position([1, 2, 0])
                .target({ local: [0, 0, 0] })
                .style({ width: 1, height: 2, color: "#FFFFFF", shadow: false }),
              h.plane,
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Room, {}, viewport)
    const screen = scene.root.children[0]
    if (screen?._tag !== "Pixels") return yield* Effect.die("Expected a world")
    const world = yield* Schema.decodeUnknownEffect(Space.World)(screen.params)
    const [lamp] = world.lights ?? []
    if (lamp?.kind !== "rectArea") return yield* Effect.die("Expected a rectangle light")
    const round = (values: ReadonlyArray<number> | undefined) => values?.map((x) => Math.round(x * 1e6) / 1e6 + 0)
    expect(round(lamp.position)).toEqual([0, 0, 2])
    expect(round(lamp.target)).toEqual([0, 0, 1])
    // A quarter turn round z takes its height's way, +y, to -x; the group doubles its sides.
    expect(round(lamp.up)).toEqual([-1, 0, 0])
    expect(round([lamp.width, lamp.height])).toEqual([1, 0.5])
    const view = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")
    const [listed, fill] = view?.lights ?? []
    expect(fill).toMatchObject({ kind: "rectArea", shadowed: false })
    if (listed?.kind !== "rectArea") return yield* Effect.die("Expected a rectangle light listed")
    expect({ ...listed, facing: round(listed.facing), up: round(listed.up) }).toEqual({
      kind: "rectArea",
      position: lamp.position,
      width: lamp.width,
      height: lamp.height,
      facing: [0, 0, -1],
      up: [-1, 0, 0],
      color: "#FFFFFF",
      intensity: 3,
      scatter: 1,
      shadowed: true,
    })
  }).pipe(Effect.provide(services)),
)

it.effect("turns a ceiling panel with its group even when its up and aim are parallel", () =>
  Effect.gen(function* () {
    const h = Space.tags
    const style = { width: 3, height: 1, color: "#FFFFFF" } as const
    const panel = h.rectAreaLight.position([0, 2, 0])
    const Room = Video.view({
      name: "Ceiling",
      view: (v) =>
        v.space(
          h.world
            .camera(camera)
            .environment({ light: false })
            .children(
              h.group
                .rotation([0, 90, 0])
                .scale([2, 1, 3])
                .children(
                  panel.target({ local: [0, 0, 0] }).style(style),
                  panel
                    .target({ world: [0, 0, 0] })
                    .up([0, -1, 0])
                    .style(style),
                ),
              h.plane,
            ),
        ),
    })
    const { scene } = yield* VideoUI.prerender(Room, {}, viewport)
    const view = Inspect.layout(scene, Metrics.empty(), new Map()).find((n) => n.kind === "Pixels")
    expect(view?.lights).toHaveLength(2)
    for (const light of view?.lights ?? []) {
      if (light.kind !== "rectArea") return yield* Effect.die("Expected a rectangle light")
      expect(light.up[0]).toBeCloseTo(1, 10)
      expect(light.width).toBeCloseTo(6, 10)
      expect(light.height).toBeCloseTo(3, 10)
    }
  }).pipe(Effect.provide(services)),
)

it.effect(
  "refuses shadow map settings, a size of nothing and a panel aimed at its own middle, saying what to change",
  () =>
    Effect.gen(function* () {
      const h = Space.tags
      const style = { width: 1, height: 1, color: "#FFFFFF" } as const
      const sample = h.rectAreaLight
        .position([0, 1, 0])
        .target({ local: [0, 0, 0] })
        .style(style)
      const failure = (light: typeof sample) =>
        Effect.flip(
          VideoUI.prerender(
            Video.view({ name: "Bad", view: (v) => v.space(h.world.camera(camera).children(light)) }),
            {},
            viewport,
          ),
        ).pipe(Effect.map(String))
      const aimed = h.rectAreaLight.position([0, 1, 0]).target({ local: [0, 0, 0] })
      // @ts-expect-error Panel shadows take a boolean.
      const shadowed = aimed.style({ ...style, shadow: { resolution: 1024 } })
      expect(yield* failure(shadowed)).toMatch(/shadow|boolean/i)
      expect(
        yield* failure(
          h.rectAreaLight
            .position([0, 1, 0])
            .target({ local: [0, 0, 0] })
            .style({ ...style, width: 0 }),
        ),
      ).toMatch(/width/)
      expect(
        yield* failure(
          h.rectAreaLight
            .position([0, 1, 0])
            .target({ local: [0, 1, 0] })
            .style(style),
        ),
      ).toMatch(/other than its middle/)
    }).pipe(Effect.provide(services)),
)

it("takes its place, aim and style before it's a light, with boolean shadows", () => {
  const tag = Space.tags.rectAreaLight
  const style = { width: 1, height: 1, color: "#FFFFFF" } as const
  Space.view({
    name: "Typed",
    view: (h) =>
      h.group.children(
        h.rectAreaLight
          .position([0, 1, 0])
          .target({ world: [0, 0, 0] })
          .up([0, 0, -1])
          .style(style),
        // Later styles add to what's set.
        h.rectAreaLight
          .position([0, 1, 0])
          .target({ local: [0, 0, 0] })
          .style(style)
          .style({ intensity: 4 }),
      ),
  })
  // @ts-expect-error Without a target it isn't a light yet.
  Space.view({ name: "Unaimed", view: (h) => h.group.children(h.rectAreaLight.position([0, 1, 0]).style(style)) })
  // @ts-expect-error Panel shadows take a boolean.
  tag.style({ ...style, shadow: { resolution: 1024 } })
  const aimed = tag.position([0, 1, 0]).target({ local: [0, 0, 0] })
  // @ts-expect-error Its size is part of its first style.
  aimed.style({ color: "#FFFFFF" })
  // @ts-expect-error A target is one point, in the group's axes or the world's.
  tag.target({ local: [0, 0, 0], world: [0, 0, 0] })
  // @ts-expect-error A panel has no shadow resolution control.
  tag.style({ ...style, resolution: 512 })
})

// An off-camera flag. The same plane is instanced as the receiver, with
// different scales and rotations. A black sky isolates the panel in metal.
const studio = spaceSource("Flag", {
  meshes: { sheet: Space.plane({ width: 2, height: 2 }), ball: Space.sphere({ radius: 1, segments: 64, rings: 32 }) },
  textures: {
    // Passes the cutoff, but cannot use the all-opaque texture proof.
    mask: { width: 1, height: 1, rgba: new Uint8Array([255, 255, 255, 254]) },
    // Only the first three rows are opaque. They stay outside the cone to the panel.
    border: {
      width: 1,
      height: 32,
      rgba: Uint8Array.from({ length: 128 }, (_, i) => (i % 4 !== 3 || i < 12 ? 255 : 0)),
    },
    hole: { width: 1, height: 1, rgba: new Uint8Array([255, 255, 255, 0]) },
    solid: { width: 1, height: 1, rgba: new Uint8Array([255, 255, 255, 255]) },
  },
})
const eye: Vec = [0, 1, 5]
const normal = unit(add(unit(eye), unit([0.6, 4, 0])))
const tilted: Vec = [(-Math.asin(normal[1]) * 180) / Math.PI, (Math.atan2(normal[0], normal[2]) * 180) / Math.PI, 0]
const overhead: Space.RectAreaLight = {
  kind: "rectArea",
  position: [0, 4, 0],
  up: [0, 0, 1],
  width: 2,
  height: 2,
  color: "#FFFFFF",
  intensity: 0.06,
}

const prepareFlag = Effect.gen(function* () {
  const { fill } = yield* studio[PrepareId]
  return Effect.fnUntraced(function* ({
    x,
    height = 2,
    target = [0, 0, 0],
    light = overhead,
    fillLight,
    receiver,
    flag,
    others = [],
    metal = false,
    rotation = tilted,
    viewHeight = 0.04,
  }: {
    x: number
    height?: number
    target?: Vec
    light?: Space.RectAreaLight
    fillLight?: Space.RectAreaLight
    receiver?: Partial<Space.Thing>
    flag?: Partial<Space.Thing>
    others?: ReadonlyArray<Space.Thing>
    metal?: boolean
    rotation?: Vec
    viewHeight?: number
  }) {
    const width = 33
    const canvas = { width, height: width, rgba: new Uint8Array(width * width * 4) }
    yield* fill(canvas, {
      camera: { position: add(eye, target), target, projection: { kind: "orthographic", height: viewHeight } },
      light: dark,
      lights: fillLight ? [light, fillLight] : [light],
      things: [
        {
          mesh: "sheet",
          position: target,
          scale: 4,
          rotation,
          color: "#FFFFFF",
          ...(metal ? { material: { roughness: 0.15, metalness: 1 } } : {}),
          ...receiver,
        },
        { mesh: "sheet", rotation: [90, 0, 0], position: add(target, [x, height, 0]), color: "#000000", ...flag },
        ...others,
      ],
    })
    const center = (16 * width + 16) * 4
    return { rgba: canvas.rgba, value: toLinear((canvas.rgba[center] ?? 0) / 255) }
  })
})

it.effect.skipIf(!spaceReady)(
  "cuts the reflected half of a panel out of the GGX highlight while half its diffuse light remains",
  () =>
    Effect.gen(function* () {
      const draw = yield* prepareFlag
      const panel = panelOf(overhead)
      for (const metal of [false, true]) {
        const finish: Finish = metal ? { albedo: 0, roughness: 0.15, f0: 1 } : { albedo: 1 }
        const clear = yield* draw({ x: 4, metal })
        const half = yield* draw({ x: 1, metal })
        const full = yield* draw({ x: 0, metal })
        const expected = reference(panel, [0, 0, 0], normal, unit(eye), finish)
        const remaining = reference(panel, [0, 0, 0], normal, unit(eye), finish, 400, ([x]) => x < 0) / expected
        expect(full.value).toBe(0)
        expect(clear.value).toBeGreaterThan(0.01)
        expect(
          Math.abs(half.value / clear.value - remaining),
          JSON.stringify({ metal, clear: clear.value, half: half.value, remaining }),
        ).toBeLessThan(0.04)
      }
    }).pipe(Effect.provide(services)),
)

// Six of the 32 columns the panel's samples stand in: wide enough to matter, narrow enough that a
// few samples spread over the panel can all agree and miss it.
it.effect.skipIf(!spaceReady)(
  "a narrow gap lets its share of the panel through and a narrow bar takes it, anywhere, by rays and by maps",
  () =>
    Effect.gen(function* () {
      const draw = yield* prepareFlag
      const width = 0.375
      const plate = (low: number, high: number) =>
        ({ position: [(low + high) / 2, 2, 0], scale: [(high - low) / 2, 1, 1] }) as const
      for (const metal of [false, true]) {
        const light = { ...overhead, intensity: metal ? 0.06 : 0.9 }
        const finish: Finish = metal ? { albedo: 0, roughness: 0.15, f0: 1 } : { albedo: 1 }
        const byMaps: Array<number> = []
        for (const middle of [-0.625, ...Array.from({ length: 13 }, (_, i) => (i - 6) / 6.5)]) {
          // Metal is turned to reflect the strip's middle, or it would show another part of the panel.
          const n: Vec = metal ? unit(add(unit(eye), unit([middle, 4, 0]))) : [0, 1, 0]
          const rotation: Vec = [(-Math.asin(n[1]) * 180) / Math.PI, (Math.atan2(n[0], n[2]) * 180) / Math.PI, 0]
          const inside = ([x]: Vec) => Math.abs(x - middle) < width / 2
          const all = reference(panelOf(light), [0, 0, 0], n, unit(eye), finish, 200)
          const through = reference(panelOf(light), [0, 0, 0], n, unit(eye), finish, 200, inside) / all
          // Halfway to the panel the strip is half as wide and half as far to a side.
          const [low, high] = [(middle - width / 2) / 2, (middle + width / 2) / 2]
          const right = { mesh: "sheet", rotation: [90, 0, 0], color: "#000000", ...plate(high, high + 3) } as const
          const clear = yield* draw({ x: 0, metal, rotation, light: { ...light, shadow: false } })
          for (const texture of [undefined, "mask"] as const) {
            // A texture with alpha exercises the depth maps for these plates. Only a few of
            // their fixed views are near what a narrow lobe reflects, so check both the worst case
            // and the mean error as the strip moves across the panel.
            const by = texture === undefined ? {} : { texture }
            const tolerance = metal ? (texture === undefined ? 0.05 : 0.23) : 0.04
            const gap = yield* draw({
              x: 0,
              metal,
              rotation,
              light,
              flag: { ...plate(low - 3, low), ...by },
              others: [{ ...right, ...by }],
            })
            const bar = yield* draw({ x: 0, metal, rotation, light, flag: { ...plate(low, high), ...by } })
            const shut = yield* draw({
              x: 0,
              metal,
              rotation,
              light,
              flag: { ...plate(low - 3, high), ...by },
              others: [{ ...right, ...by }],
            })
            const said = JSON.stringify({ metal, middle, texture, through })
            const errors = [
              Math.abs(gap.value / clear.value - through),
              Math.abs(bar.value / clear.value - (1 - through)),
            ]
            if (metal && texture !== undefined) byMaps.push(...errors)
            expect(Math.max(...errors), said).toBeLessThan(tolerance)
            expect(shut.value, `shut ${said}`).toBe(0)
          }
        }
        if (metal) expect(byMaps.reduce((sum, error) => sum + error, 0) / byMaps.length).toBeLessThan(0.13)
      }
    }).pipe(Effect.provide(services)),
)

// Where a metal floor reflects past a corner of the panel, it shows only the edge of its highlight.
// The samples spread over the panel mostly miss that part of it.
it.effect.skipIf(!spaceReady)("a plate that hides a panel's corner takes the edge of its highlight too", () =>
  Effect.gen(function* () {
    const { fill } = yield* studio[PrepareId]
    const light: Space.RectAreaLight = {
      kind: "rectArea",
      position: [-2.2, 3.2, -1.2],
      target: [0, 0, 0],
      width: 1.4,
      height: 1.4,
      color: "#FFFFFF",
      intensity: 0.2,
    }
    const from: Vec = [0, 2.6, 4.6]
    const plate = { x: -1.66, y: 1.15, z: 0.35, wide: 0.45, deep: 0.6 }
    const draw = Effect.fnUntraced(function* (at: Vec, shadow: boolean) {
      const rgba = new Uint8Array(9 * 9 * 4)
      yield* fill(
        { width: 9, height: 9, rgba },
        {
          camera: { position: from, target: at, projection: { kind: "orthographic", height: 0.001 } },
          light: dark,
          lights: [{ ...light, shadow }],
          things: [
            {
              mesh: "sheet",
              scale: 4,
              rotation: [-90, 0, 0],
              color: "#FFFFFF",
              material: { roughness: 0.15, metalness: 1 },
            },
            {
              mesh: "sheet",
              rotation: [90, 0, 0],
              position: [plate.x, plate.y, plate.z],
              scale: [plate.wide, plate.deep, 1],
              color: "#000000",
            },
          ],
        },
      )
      return toLinear((rgba[(4 * 9 + 4) * 4] ?? 0) / 255)
    })
    const finish: Finish = { albedo: 0, roughness: 0.15, f0: 1 }
    for (const at of [
      [-1.497, 0, 1.966],
      [-1.496, 0, 2.01],
      [-1.514, 0, 1.922],
    ] satisfies Array<Vec>) {
      const toward = unit(sub(from, at))
      const open = (point: Vec) => {
        const way = plate.y / point[1]
        const [x, , z] = add(at, times(sub(point, at), way))
        return Math.abs(x - plate.x) > plate.wide || Math.abs(z - plate.z) > plate.deep
      }
      const all = reference(panelOf(light), at, [0, 1, 0], toward, finish, 200)
      const left = reference(panelOf(light), at, [0, 1, 0], toward, finish, 200, open) / all
      const clear = yield* draw(at, false)
      const shown = (yield* draw(at, true)) / clear
      expect(clear).toBeGreaterThan(0.1)
      expect(Math.abs(shown - left), JSON.stringify({ at, left, shown })).toBeLessThan(0.15)
    }
  }).pipe(Effect.provide(services)),
)

// The share of a panel's light that a 17 by 17 close-up of one point gets, against the same with
// `shadow: false`. By rays each pixel moves the samples its own way, so the mean over the picture
// tells whether some of the panel is never looked at.
const prepareShare = Effect.gen(function* () {
  const { fill } = yield* studio[PrepareId]
  const side = 17
  return Effect.fnUntraced(function* (options: {
    readonly at: Vec
    readonly from: Vec
    readonly light: Space.RectAreaLight
    readonly receiver: Space.Thing
    readonly blockers: ReadonlyArray<Omit<Space.Thing, "mesh">>
    readonly method: "rays" | "maps"
  }) {
    const { at, from, light, receiver, blockers, method } = options
    // A texture with alpha exercises the depth maps for these plates.
    const by = method === "maps" ? { texture: "mask" } : {}
    const plates = blockers.map((blocker) => ({ mesh: "sheet", color: "#000000", ...by, ...blocker }) as const)
    const mean = Effect.fnUntraced(function* (shadow: boolean) {
      const rgba = new Uint8Array(side * side * 4)
      yield* fill(
        { width: side, height: side, rgba },
        {
          camera: { position: add(at, from), target: at, projection: { kind: "orthographic", height: 0.0005 } },
          light: dark,
          lights: [{ ...light, shadow }],
          things: [receiver, ...(shadow ? plates : [])],
        },
      )
      let sum = 0
      for (let i = 0; i < rgba.length; i += 4) sum += toLinear((rgba[i] ?? 0) / 255)
      return sum / (side * side)
    })
    const clear = yield* mean(false)
    return { clear, fraction: (yield* mean(true)) / clear }
  })
})

// The top of the panel is 0.02 over the floor and the point is 0.02 in front of it. The highest of
// 32 samples over the whole panel would be under the floor, though the point sees the sliver.
it.effect.skipIf(!spaceReady)("a panel almost all under the floor lights it by the sliver that shows", () =>
  Effect.gen(function* () {
    const share = yield* prepareShare
    const at: Vec = [0, 0, 0.02]
    const from: Vec = [0.3, 1.2, 3]
    for (const metal of [false, true]) {
      const finish: Finish = metal ? { albedo: 0, roughness: 0.15, f0: 1 } : { albedo: 1 }
      const sunk = {
        ...overhead,
        position: [0, -0.98, 0],
        target: [0, -0.98, 1],
        up: [0, 1, 0],
        width: 1,
        height: 2,
      } satisfies Space.RectAreaLight
      const seen = reference(panelOf({ ...sunk, intensity: 1 }), at, [0, 1, 0], unit(from), finish)
      const light = { ...sunk, intensity: 0.6 / seen }
      const receiver: Space.Thing = {
        mesh: "sheet",
        scale: 4,
        rotation: [-90, 0, 0],
        color: "#FFFFFF",
        ...(metal ? { material: { roughness: 0.15, metalness: 1 } } : {}),
      }
      // Halfway to the panel, from `low` to `high` across it.
      const wall = (low: number, high: number) =>
        ({ position: [(low + high) / 2, 0.5, 0.01], scale: [(high - low) / 2, 0.501, 1] }) as const
      for (const method of ["rays", "maps"] as const) {
        const said = JSON.stringify({ metal, method })
        const of = (blockers: ReadonlyArray<Omit<Space.Thing, "mesh">>) =>
          share({ at, from, light, receiver, blockers, method })
        const open = yield* of([])
        expect(open.clear).toBeGreaterThan(0.05)
        expect(Math.abs(open.fraction - 1), `open ${said}`).toBeLessThan(0.01)
        expect((yield* of([wall(-3, 3)])).fraction, `shut ${said}`).toBe(0)
        const left = reference(panelOf(light), at, [0, 1, 0], unit(from), finish, 400, ([x]) => x < 0) / 0.6
        const { fraction: half } = yield* of([wall(0, 3)])
        expect(Math.abs(half - left), `half ${half} of ${left} ${said}`).toBeLessThan(0.1)
      }
    }
  }).pipe(Effect.provide(services)),
)

// A strip across the panel, a tenth of it, at slants where a regular lattice of samples leaves whole
// bands empty: 3u + v and the like.
it.effect.skipIf(!spaceReady)("a slanted gap lets its share of the panel through and a slanted bar takes it", () =>
  Effect.gen(function* () {
    const share = yield* prepareShare
    const width = 0.65 / Math.hypot(3, 1)
    const panel = sidesOf(overhead)
    for (const metal of [false, true]) {
      const light = { ...overhead, intensity: metal ? 0.06 : 0.9 }
      const finish: Finish = metal ? { albedo: 0, roughness: 0.15, f0: 1 } : { albedo: 1 }
      for (const [p, q] of [
        [3, 1],
        [1, 1],
        [1, -2],
      ] as const) {
        const length = Math.hypot(p, q)
        // Across the strip, on the panel.
        const along = add(times(panel.right, p / length), times(panel.top, q / length))
        const turn = (Math.atan2(-along[2], along[0]) * 180) / Math.PI
        for (let i = 0; i < 9; i++) {
          const middle = (((i - 4) / 4.5) * 0.6 * (Math.abs(p) + Math.abs(q))) / length
          const n: Vec = metal ? unit(add(unit(eye), unit(add([0, 4, 0], times(along, middle))))) : [0, 1, 0]
          const inside = (point: Vec) => Math.abs(dot(point, along) - middle) < width / 2
          const all = reference(panelOf(light), [0, 0, 0], n, unit(eye), finish, 200)
          const through = reference(panelOf(light), [0, 0, 0], n, unit(eye), finish, 200, inside) / all
          // Halfway to the panel the strip is half as wide and half as far to a side.
          const slab = (low: number, high: number) =>
            ({
              rotation: [90, turn, 0],
              position: add([0, 2, 0], times(along, (low + high) / 4)),
              scale: [(high - low) / 4, 3, 1],
            }) as const
          const [low, high] = [middle - width / 2, middle + width / 2]
          const receiver: Space.Thing = {
            mesh: "sheet",
            scale: 4,
            rotation: [(-Math.asin(n[1]) * 180) / Math.PI, (Math.atan2(n[0], n[2]) * 180) / Math.PI, 0],
            color: "#FFFFFF",
            ...(metal ? { material: { roughness: 0.15, metalness: 1 } } : {}),
          }
          // The depth maps' fixed views are too few for a narrow lobe, so only their matte light is held.
          for (const method of metal ? (["rays"] as const) : (["rays", "maps"] as const)) {
            const of = (blockers: ReadonlyArray<Omit<Space.Thing, "mesh">>) =>
              share({ at: [0, 0, 0], from: eye, light, receiver, blockers, method })
            const tolerance = method === "maps" ? 0.09 : metal ? 0.07 : 0.04
            const said = JSON.stringify({ metal, method, p, q, middle, through })
            const { clear, fraction: gap } = yield* of([slab(-4, low), slab(high, 4)])
            const { fraction: bar } = yield* of([slab(low, high)])
            expect(clear).toBeGreaterThan(0.05)
            expect(Math.abs(gap - through), `gap ${gap} ${said}`).toBeLessThan(tolerance)
            expect(Math.abs(bar - (1 - through)), `bar ${bar} ${said}`).toBeLessThan(tolerance)
          }
        }
      }
    }
  }).pipe(Effect.provide(services)),
)

// A lobe wider than a part of the panel gets no samples of its own. They fade out as it widens, so
// a finish that roughens little by little shows no line where they stop.
it.effect.skipIf(!spaceReady)("a half covered highlight changes smoothly as its metal roughens", () =>
  Effect.gen(function* () {
    const share = yield* prepareShare
    const n = unit(add(unit(eye), unit([0.3, 4, 0.2])))
    let previous: number | undefined
    for (let i = 0; i <= 60; i++) {
      const roughness = 0.24 + i * 0.004
      const receiver: Space.Thing = {
        mesh: "sheet",
        scale: 4,
        rotation: [(-Math.asin(n[1]) * 180) / Math.PI, (Math.atan2(n[0], n[2]) * 180) / Math.PI, 0],
        color: "#FFFFFF",
        material: { roughness, metalness: 1 },
      }
      const { clear, fraction: next } = yield* share({
        at: [0, 0, 0],
        from: eye,
        light: { ...overhead, intensity: 0.05 },
        receiver,
        blockers: [{ rotation: [90, 25, 0], position: [0.62, 2, 0.1], scale: [0.5, 3, 1] }],
        method: "rays",
      })
      expect(clear).toBeGreaterThan(0.05)
      if (previous !== undefined) expect(Math.abs(next - previous), `roughness ${roughness}`).toBeLessThan(0.015)
      previous = next
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("honors panel and mesh switches and the shadow pass's actual texture cutouts", () =>
  Effect.gen(function* () {
    const draw = yield* prepareFlag
    const clear = yield* draw({ x: 4 })
    const fillLight = { ...overhead, shadow: false }
    expect((yield* draw({ x: 0, fillLight })).value).toBe(clear.value)
    expect((yield* draw({ x: 0, light: fillLight, fillLight: overhead })).value).toBe(clear.value)
    for (const edit of [
      { light: { ...overhead, shadow: false } },
      { receiver: { shadow: { receive: false } } },
      { flag: { shadow: { cast: false } } },
      { flag: { material: { opacity: 0.2 } } },
      { flag: { texture: "hole" } },
    ]) {
      expect((yield* draw({ x: 0, ...edit })).value).toBeCloseTo(clear.value, 3)
    }
    expect((yield* draw({ x: 0, flag: { texture: "solid" } })).value).toBe(0)
    expect((yield* draw({ x: 0, flag: { material: { opacity: 0.2 }, shadow: { cast: true } } })).value).toBe(0)
    expect((yield* draw({ x: 0, height: 5 })).value).toBe(clear.value)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)(
  "the penumbra follows panel width, orientation and distance, including out of order",
  () =>
    Effect.gen(function* () {
      const draw = yield* prepareFlag
      const base = { rotation: [-90, 0, 0], light: { ...overhead, intensity: 0.8, width: 1 } } as const
      const at = (x: number) => draw({ ...base, x })
      const sought = yield* at(1.0625)
      // The first draw of a newly uploaded mesh must see the same geometry
      // as subsequent frames, even when Metal builds it asynchronously.
      for (let attempt = 0; attempt < 5; attempt++) {
        const first = yield* (yield* prepareFlag)({ ...base, x: 1.0625 })
        expect(Buffer.from(first.rgba).equals(Buffer.from(sought.rgba))).toBe(true)
      }
      const narrow = yield* at(1.25)
      const wide = yield* draw({ ...base, x: 1.25, light: { ...base.light, width: 2 } })
      const turned = yield* draw({ ...base, x: 1.25, light: { ...base.light, up: [1, 0, 0] } })
      const near = yield* draw({ ...base, x: 1.25, height: 0.5, light: { ...base.light, width: 2 } })
      expect(wide.value).toBeLessThan(narrow.value - 0.12)
      expect(turned.value).toBeCloseTo(wide.value, 1)
      expect(near.value).toBe(narrow.value)
      let previous = 0
      for (let i = 0; i <= 32; i++) {
        const frame = yield* at(0.75 + i / 64)
        expect(frame.value).toBeGreaterThanOrEqual(previous)
        expect(frame.value - previous).toBeLessThan(0.065)
        previous = frame.value
        if (i === 20) expect(frame.rgba).toEqual(sought.rgba)
      }
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps a concave sweep free of self-shadow at partially covered triangle edges", () =>
  Effect.gen(function* () {
    // A quarter circle facing the light. Each strip sees the entire panel,
    // even where two strips share a pixel but only one covers its center.
    const sweep = Space.loft({
      caps: false,
      sections: [-8, 8].map((x): Array<Vec> => [
        ...Array.from({ length: 25 }, (_, i): Vec => {
          const angle = (Math.PI * i) / 48
          return [x, 2 * (1 - Math.cos(angle)), -2 * Math.sin(angle)]
        }),
        [x, -1, -3],
      ]),
    })
    const { fill } = yield* spaceSource("Sweep", { meshes: { sweep }, textures: {} })[PrepareId]
    const draw = Effect.fnUntraced(function* (shadow: boolean, antialias: boolean) {
      const width = 128
      const height = 96
      const rgba = new Uint8Array(width * height * 4)
      yield* fill(
        { width, height, rgba },
        {
          camera: { position: [2, 3, 5], target: [0, 0.6, -1.4], projection: { kind: "perspective", fov: 12 } },
          light: dark,
          lights: [{ ...overhead, position: [-2, 3, 2], target: [0, 0.6, -1.4], intensity: 0.4, shadow }],
          things: [{ mesh: "sweep", color: "#FFFFFF" }],
          antialias,
        },
      )
      return rgba
    })
    for (const antialias of [true, false]) {
      const clear = yield* draw(false, antialias)
      const lit = yield* draw(true, antialias)
      expect(Math.min(...clear)).toBeGreaterThan(70)
      expect(
        lit.findIndex((value, i) => value !== clear[i]),
        `antialias=${antialias}`,
      ).toBe(-1)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps a close blocker between the receiver and the panel", () =>
  Effect.gen(function* () {
    const draw = yield* prepareFlag
    // At this height the camera ray passes outside the flag, but all the
    // rays to the panel cross it. A large uniform bias would skip it.
    const close = { x: 0, rotation: [-90, 0, 0], height: 0.00005, flag: { scale: 0.0001 }, viewHeight: 0.001 } as const
    expect((yield* draw({ ...close, flag: { ...close.flag, shadow: { cast: false } } })).value).toBeGreaterThan(0.01)
    expect((yield* draw(close)).value).toBe(0)
  }).pipe(Effect.provide(services)),
)

const floorPanel = { ...overhead, intensity: 0.8 }
const floorShot = { rotation: [-90, 0, 0], light: floorPanel, viewHeight: 0.0005 } as const

it.effect.skipIf(!spaceReady)("keeps a panel contact shadow when the whole shot moves", () =>
  Effect.gen(function* () {
    const draw = yield* prepareFlag
    const targets: ReadonlyArray<Vec> = [
      [0, 0, 0],
      [50, 0, 0],
      [250, 0, 0],
      [500, 0, 0],
      [1000, 0, 0],
      [0, -500, 0],
      [0, 0, -500],
    ]
    for (const target of targets) {
      const light = { ...floorPanel, position: add(target, floorPanel.position), target }
      const shot = { ...floorShot, target, light, x: 0, height: 0.001 }
      const flag = { scale: [0.0005, 0.002, 1] } as const
      const clear = yield* draw({ ...shot, flag: { ...flag, shadow: { cast: false } } })
      expect(clear.value / light.intensity, String(target)).toBeCloseTo(1, 2)
      expect((yield* draw({ ...shot, flag })).value, String(target)).toBe(0)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps a panel contact shadow with an opaque picture behind the panel", () =>
  Effect.gen(function* () {
    const draw = yield* prepareFlag
    const behind = { mesh: "sheet", position: [20, 8, 0], color: "#FFFFFF", texture: "solid" } as const
    for (const height of [0.01, 0.02, 0.03, 0.04, 0.05]) {
      const shot = { ...floorShot, x: 0, height, flag: { scale: [1, 2 * height, 1] } } as const
      expect((yield* draw(shot)).value, String(height)).toBe(0)
      expect((yield* draw({ ...shot, others: [behind] })).value, String(height)).toBe(0)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("tracks a thin moving flag without a jump in panel light", () =>
  Effect.gen(function* () {
    const draw = yield* prepareFlag
    // Halfway to the light, the flag hides a strip twice its width. Integrate that
    // strip directly so the reference never snaps an edge to a sample column.
    const diffuse = (center: number, halfWidth: number) =>
      reference(
        { center: [center, 4, 0], right: [halfWidth, 0, 0], top: [0, 0, 1], radiance: 1 },
        [0, 0, 0],
        [0, 1, 0],
        unit(eye),
        { albedo: 1 },
        32,
      )
    const full = diffuse(0, 1)
    let previousError: number | undefined
    for (let i = 0; i <= 16; i++) {
      const x = -0.36 + i * 0.006
      const { value } = yield* draw({ ...floorShot, viewHeight: 0.01, x, height: 2, flag: { scale: [0.09, 1, 1] } })
      const expected = 1 - diffuse(2 * x, 0.18) / full
      const fraction = value / floorPanel.intensity
      const error = fraction - expected
      const sample = JSON.stringify({ x, fraction, expected, previousError })
      // Allow one of 32 columns to cross the edge, plus 8-bit rounding.
      expect(Math.abs(error), sample).toBeLessThan(0.04)
      if (previousError !== undefined) expect(Math.abs(error - previousError), sample).toBeLessThan(0.04)
      previousError = error
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("combines cutouts and rigid shadows on the same segment to the panel", () =>
  Effect.gen(function* () {
    const draw = yield* prepareFlag
    const matte = { rotation: [-90, 0, 0], light: { ...overhead, intensity: 0.9 } } as const
    const clear = yield* draw({ ...matte, x: 4 })
    const mapped = { mesh: "sheet", rotation: [90, 0, 0], position: [1, 2, 0], texture: "mask" } as const
    // Two flags on the right still leave half the panel. Opposite halves close it.
    const same = yield* draw({ ...matte, x: 1, others: [mapped] })
    const opposite = yield* draw({ ...matte, x: -1, others: [mapped] })
    expect(same.value / clear.value).toBeCloseTo(0.5, 1)
    expect(opposite.value / clear.value).toBeLessThan(0.03)
    // A hole exposes the rigid flag. Here the map covers the entire panel's projection.
    const hole = { ...mapped, position: [0, 2, 0], texture: "hole" } as const
    const close = { ...matte, x: 0, height: 0.00005, flag: { scale: 0.0001 }, viewHeight: 0.001 } as const
    expect((yield* draw({ ...close, others: [hole] })).value).toBe(0)
    expect((yield* draw({ ...close, flag: { ...close.flag, texture: "solid" } })).value).toBe(0)
    // A cutout in front of the panel but outside the pyramid must leave the
    // moving pixel samples for a narrow reflection alone.
    const flag = { x: 0.85, metal: true }
    const alone = yield* draw(flag)
    const aside = { ...mapped, position: [3, 2, 0] } as const
    const together = yield* draw({ ...flag, others: [aside] })
    expect(together.rgba).toEqual(alone.rgba)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("preserves a narrow reflection while a hole moves across the light", () =>
  Effect.gen(function* () {
    const draw = yield* prepareFlag
    // The edge at x=0.3 halfway to the light cuts the reflected direction at x=0.6.
    const scene = { x: 1.3, receiver: { material: { roughness: 0.1, metalness: 1 } } }
    const alone = yield* draw(scene)
    const clear = yield* draw({ ...scene, x: 4 })
    expect(alone.value).toBeGreaterThan(0.1 * clear.value)
    expect(alone.value).toBeLessThan(0.9 * clear.value)
    for (const texture of ["hole", "border"]) {
      for (const x of [-0.8, -0.5, 0, 0.3, 0.5, 0.8, 0]) {
        const masked = yield* draw({
          ...scene,
          others: [{ mesh: "sheet", rotation: [90, 0, 0], scale: [0.04, 2, 1], position: [x, 2.25, 0], texture }],
        })
        expect(masked.rgba).toEqual(alone.rgba)
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps the point light's full caster set beside a mixed panel", () =>
  Effect.gen(function* () {
    const { fill } = yield* studio[PrepareId]
    const point: Space.PointLight = {
      kind: "point",
      position: [2, 4, -1],
      color: "#ff0000",
      range: 8,
      intensity: 2,
      shadow: { resolution: 256, softness: 0 },
    }
    const panel: Space.RectAreaLight = {
      ...overhead,
      position: [-2, 4, -1],
      width: 1,
      height: 1,
      color: "#00ff00",
      intensity: 0.5,
    }
    const draw = Effect.fnUntraced(function* (...lights: Array<Space.PointLight | Space.RectAreaLight>) {
      const rgba = new Uint8Array(65 * 65 * 4)
      yield* fill(
        { width: 65, height: 65, rgba },
        {
          camera: { position: [0, 4, 2], target: [0, 0, 0], projection: { kind: "orthographic", height: 3 } },
          light: dark,
          lights,
          things: [
            { mesh: "sheet", scale: 4, rotation: [-90, 0, 0] },
            { mesh: "sheet", rotation: [90, 0, 0], position: [-0.32, 1, -0.1], scale: [0.24, 0.75, 1] },
            { mesh: "sheet", rotation: [90, 0, 0], position: [0.32, 1, -0.1], scale: [0.24, 0.75, 1], texture: "mask" },
          ],
        },
      )
      return rgba
    })
    const both = yield* draw(panel, point)
    for (const [channel, light] of [point, panel].entries()) {
      const alone = yield* draw(light)
      const clear = yield* draw({ ...light, shadow: false })
      const pick = (_: number, index: number) => index % 4 === channel
      expect(both.filter(pick)).toEqual(alone.filter(pick))
      expect(
        alone.some((v, j) => pick(v, j) && v === 0 && (clear[j] ?? 0) > 0),
        light.kind,
      ).toBe(true)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("occludes scattering with both the mapped and traced halves of a screen", () =>
  Effect.gen(function* () {
    const { fill } = yield* studio[PrepareId]
    const draw = Effect.fnUntraced(function* (left: boolean, right: boolean) {
      const rgba = new Uint8Array(33 * 33 * 4)
      yield* fill(
        { width: 33, height: 33, rgba },
        {
          camera: { position: [0, 0, 4], target: [0, 0, 0], projection: { kind: "orthographic", height: 0.1 } },
          light: dark,
          background: "black",
          fog: { color: "black", near: 0, far: 8, scatter: { strength: 1 } },
          lights: [{ ...overhead, intensity: 0.075 }],
          things: [
            { mesh: "sheet", rotation: [90, 0, 0], position: [-1, 2, 0], scale: [1, 6, 1], shadow: { cast: left } },
            {
              mesh: "sheet",
              rotation: [90, 0, 0],
              position: [1, 2, 0],
              scale: [1, 6, 1],
              texture: right ? "mask" : "hole",
            },
          ],
        },
      )
      return rgba[4 * (16 * 33 + 16)] ?? 0
    })
    const clear = yield* draw(false, false)
    const shut = yield* draw(true, true)
    for (const half of [yield* draw(true, false), yield* draw(false, true)]) {
      expect(half).toBeLessThan(clear)
      expect(half).toBeGreaterThan(shut)
    }
    expect(shut).toBeLessThan(clear / 4)
  }).pipe(Effect.provide(services)),
)

// A rod, a sheet and a cube, then the same in a mesh with two specks far off on opposite sides.
// The box round the second holds the whole scene, so nothing tells a point that its panel is open
// before its rays do. The specks themselves never stand in the light's way.
const blockers = {
  rod: Space.box({ width: 0.02, height: 0.02, depth: 3 }),
  sheet: Space.plane({ width: 0.9, height: 0.4 }),
  cube: Space.box({ width: 0.3, height: 0.3, depth: 0.3 }),
}
const specked = (mesh: Space.Mesh): Space.Mesh => {
  const count = mesh.positions.length / 3
  const speck = (at: number) => [at, at, at, at + 0.01, at, at, at, at + 0.01, at]
  return {
    ...(mesh.doubleSided === undefined ? {} : { doubleSided: mesh.doubleSided }),
    positions: Float32Array.from([...mesh.positions, ...speck(-40), ...speck(40)]),
    normals: Float32Array.from([...mesh.normals, ...Array.from({ length: 6 }, () => [0, 0, 1]).flat()]),
    triangles: Uint32Array.from([...mesh.triangles, ...Array.from({ length: 6 }, (_, i) => count + i)]),
  }
}
const parted = spaceSource("Parted", {
  meshes: {
    floor: Space.plane({ width: 8, height: 8 }),
    ball: Space.sphere({ radius: 0.6, segments: 32, rings: 16 }),
    ...blockers,
    rodFar: specked(blockers.rod),
    sheetFar: specked(blockers.sheet),
    cubeFar: specked(blockers.cube),
  },
  textures: {},
})

it.effect.skipIf(!spaceReady)(
  "skips a panel's rays only where they'd all miss: thin blockers at any pose shade the same either way",
  () =>
    Effect.gen(function* () {
      const { fill } = yield* parted[PrepareId]
      const width = 128
      const draw = Effect.fnUntraced(function* (things: ReadonlyArray<Space.Thing>, shadow = true) {
        const canvas = { width, height: width, rgba: new Uint8Array(width * width * 4) }
        yield* fill(canvas, {
          camera: { position: [0, 2.5, 4], target: [0, 0.4, 0], projection: { kind: "perspective", fov: 45 } },
          light: dark,
          lights: [{ ...overhead, shadow, position: [0.5, 3, 0.8], width: 1.4, height: 0.6, intensity: 0.8 }],
          things: [
            { mesh: "floor", rotation: [-90, 0, 0], color: "#C0C0C0" },
            { mesh: "ball", position: [-0.8, 0.6, 0], color: "#FFFFFF", material: { roughness: 0.15, metalness: 1 } },
            {
              mesh: "ball",
              position: [0.8, 0.6, 0],
              color: "#C04040",
              material: { roughness: 0.8, coat: { roughness: 0.08 } },
            },
            ...things,
          ],
        })
        return Buffer.from(canvas.rgba)
      })
      const open = yield* draw([])
      let shaded = 0
      for (let i = 0; i < 24; i++) {
        // Spread the poses over the space the light crosses, some of them outside its way.
        const spread = (k: number) => ((i + 1) * k) % 1
        const pose = {
          position: [spread(0.7549) * 3 - 1.5, 0.3 + spread(0.5698) * 2.6, spread(0.3819) * 3 - 1] as const,
          rotation: [spread(0.618) * 180, spread(0.4142) * 180, spread(0.7321) * 180] as const,
          color: "#101010",
        }
        const mesh = (["rod", "sheet", "cube"] as const)[i % 3] ?? "rod"
        const near = yield* draw([{ mesh, ...pose }])
        const far = yield* draw([{ mesh: `${mesh}Far` as const, ...pose }])
        expect(near.equals(far), `${mesh} ${JSON.stringify(pose)}`).toBe(true)
        if (!near.equals(open)) shaded++
      }
      expect(shaded).toBeGreaterThan(20)
      // Past 64 casters some share a box. Small ones behind the panel's face block nothing.
      const rod = { mesh: "rod", position: [0.3, 1.6, 0.4], rotation: [0, 30, 0], color: "#101010" } as const
      const crowd = Array.from({ length: 200 }, (_, i): Space.Thing => ({
        mesh: "cube",
        scale: 0.2,
        position: [(i % 20) - 10, 9 + Math.floor(i / 20), 4],
        color: "#101010",
      }))
      expect((yield* draw([rod, ...crowd])).equals(yield* draw([rod]))).toBe(true)
      // With nothing in front of the panel its shadows change nothing.
      const above = { mesh: "sheet", position: [0.5, 5, 1.2], color: "#101010", rotation: [90, 0, 0] } as const
      expect((yield* draw([above])).equals(open)).toBe(true)
      expect((yield* draw([above], false)).equals(open)).toBe(false)
    }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("a curved part loses its metal or clear-coat stripe on the reflected side", () =>
  Effect.gen(function* () {
    const draw = yield* prepareFlag
    // Put the normal that reflects x = 0.6 at the front of the sphere.
    for (const material of [
      { roughness: 0.15, metalness: 1 },
      { roughness: 1, coat: { roughness: 0.08 } },
    ]) {
      const receiver = {
        mesh: "ball",
        scale: 1,
        rotation: [0, 0, 0],
        position: times(normal, -1),
        color: material.coat ? "#000000" : "#FFFFFF",
        material,
      } satisfies Space.Thing
      const clear = yield* draw({ x: 4, receiver })
      const cut = yield* draw({ x: 1, receiver })
      const kept = yield* draw({ x: -1, receiver })
      expect(clear.value).toBeGreaterThan(0.01)
      expect(cut.value).toBeLessThan(clear.value * 0.12)
      expect(kept.value).toBeGreaterThan(clear.value * 0.85)
      expect((yield* draw({ x: 0, receiver })).value).toBe(0)
    }
  }).pipe(Effect.provide(services)),
)
