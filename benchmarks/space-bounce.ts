import { BunServices } from "@effect/platform-bun"
import { Effect, FileSystem } from "effect"
import {
  type Case,
  cameras,
  draw,
  inPicture,
  panelPoints,
  patches,
  reference,
  sample,
  type Vec3,
  world,
} from "../tests/fixtures/bounce-corner.ts"

// Light bounced off a lit colored panel onto a matte white housing in its shadow, measured against
// a reference that integrates the panel's light over the housing's patches (issue #570): the
// corner and the reference are in tests/fixtures/bounce-corner.ts.
//
// Each row prints, for two patches on the housing's face toward the panel and one on its top, the
// light the render shows (linear, from its 8-bit pixels) and the reference's. Then it times the
// world at 1080p with and without the bounce, draws it shuffled and in parallel against in order,
// and prints what the GPU holds.
//
//   bun benchmarks/space-bounce.ts             # every case, then the 1080p timing
//   bun benchmarks/space-bounce.ts quick       # the cases only

const cases: ReadonlyArray<Case> = [
  { name: "red", panel: "red" },
  { name: "blue", panel: "blue" },
  { name: "gray", panel: "gray" },
  { name: "red, far", panel: "red", away: 1.2 },
  { name: "red, lamp off", panel: "red", lit: false },
  { name: "red, blocked", panel: "red", blocked: true },
  { name: "red, panel out of picture", panel: "red", framing: "close" },
  { name: "red, ambient 0.15", panel: "red", ambient: 0.15 },
  { name: "red, ambient 0.15, occlusion 0.6", panel: "red", ambient: 0.15, occlusion: 0.6 },
  { name: "red, occlusion 1.5", panel: "red", occlusion: 1.5 },
  { name: "red, ambient 0.15, occlusion 1.5", panel: "red", ambient: 0.15, occlusion: 1.5 },
  { name: "red, half the panel in shadow", panel: "red", shade: true },
  { name: "red, reflecting its surroundings", panel: "red", reflects: true },
]

const fmt = (v: Vec3 | undefined) => (v === undefined ? "  —  " : v.map((c) => c.toFixed(3)).join(" "))

const measure = (bounce: boolean) =>
  Effect.gen(function* () {
    const [width, height] = [640, 360]
    console.log(`\n${bounce ? "with" : "without"} bounce — light on the housing, render / reference (r g b)`)
    for (const shot of cases) {
      const camera = cameras[shot.framing ?? "wide"]
      const rgba = yield* draw(world({ ...shot, bounce }), width, height)
      const row = [shot.name.padEnd(36)]
      for (const [name, patch] of Object.entries(patches)) {
        if (!inPicture(camera, width, height, patch.at)) continue
        const shown = sample(rgba, width, height, camera, patch.at)
        const { light, covered } = reference(shot, patch.at, patch.normal)
        // The sky's ambient light the panel hides, and the panel's own light.
        const ambient = shot.ambient ?? 0
        const sky = ambient * (1 - covered)
        const expected: Vec3 = [light[0] + sky, light[1] + sky, light[2] + sky]
        row.push(`${name} ${fmt(shown)} / ${fmt(expected)}`)
      }
      const panelShown = panelPoints(shot.away ?? 0).some((point) => inPicture(camera, width, height, point))
      row.push(panelShown ? "panel in picture" : "panel out of picture")
      console.log(row.join("  "))
    }
  })

/**
 * The panel drawn sliding away, and the housing sliding along its face past it, a frame a step: how
 * far each frame's light on the face is from the reference, and how much more it changes from one
 * frame to the next than the reference does: a flicker would show there.
 */
const motion = Effect.gen(function* () {
  const [width, height] = [640, 360]
  const camera = cameras.wide
  for (const [name, step] of [
    ["panel sliding away", (k: number): Case => ({ name: "", panel: "red", away: k * 0.05 })],
    ["housing sliding along its face", (k: number): Case => ({ name: "", panel: "red", slide: (k - 12) * 0.013 })],
  ] as const) {
    const shown: Array<number> = []
    const expected: Array<number> = []
    for (let k = 0; k < 25; k++) {
      const shot = step(k)
      const at: Vec3 = [0.5, 0.15 + (shot.slide ?? 0), 0]
      const rgba = yield* draw(world({ ...shot, bounce: true }), width, height)
      shown.push(sample(rgba, width, height, camera, at)?.[0] ?? Number.NaN)
      expected.push(reference(shot, at, [1, 0, 0]).light[0])
    }
    const error = Math.max(...shown.map((v, k) => Math.abs(v - (expected[k] ?? 0)) / (expected[k] ?? 1)))
    const jitter = Math.max(
      ...shown.slice(1, -1).map((v, k) => {
        const curve = (shown[k] ?? 0) - 2 * v + (shown[k + 2] ?? 0)
        const truth = (expected[k] ?? 0) - 2 * (expected[k + 1] ?? 0) + (expected[k + 2] ?? 0)
        return Math.abs(curve - truth)
      }),
    )
    console.log(
      `${name.padEnd(32)} most off the reference ${(error * 100).toFixed(1)}%, most frame-to-frame bend past it ${jitter.toFixed(4)} (light ${Math.min(...shown).toFixed(3)} to ${Math.max(...shown).toFixed(3)})`,
    )
  }
})

/** The same frames drawn in order, alone, and shuffled four at a time: each must come out the same. */
const independent = Effect.gen(function* () {
  const shot = (k: number): Case => ({ name: "", panel: "red", away: k * 0.1, bounce: true })
  const shots = Array.from({ length: 12 }, (_, k) => shot(k))
  const hash = (rgba: Uint8Array) => {
    let h = 2_166_136_261
    for (const byte of rgba) h = Math.imul(h ^ byte, 16_777_619)
    return h >>> 0
  }
  const inOrder = yield* Effect.forEach(shots, (shot) => draw(world(shot), 640, 360).pipe(Effect.map(hash)))
  const alone = hash(yield* draw(world(shot(7)), 640, 360))
  const order = shots.map((_, k) => (k * 5) % shots.length)
  const shuffled = yield* Effect.forEach(
    order,
    (k) => draw(world(shot(k)), 640, 360).pipe(Effect.map((rgba) => [k, hash(rgba)] as const)),
    { concurrency: 4 },
  )
  const same = shuffled.every(([k, value]) => inOrder[k] === value) && alone === inOrder[7]
  console.log(
    `\n12 frames in order, frame 7 alone, and all shuffled four at a time: ${same ? "the same" : "DIFFERENT"}`,
  )
})

/** Milliseconds a 1080p frame takes, over `count` frames after a few to warm up. */
const timed = (shot: Case, count = 30) =>
  Effect.gen(function* () {
    const scene = world(shot)
    for (let k = 0; k < 3; k++) yield* draw(scene, 1920, 1080)
    const start = performance.now()
    for (let k = 0; k < count; k++) yield* draw(scene, 1920, 1080)
    return (performance.now() - start) / count
  })

const timing = Effect.gen(function* () {
  console.log("\n1080p, a frame drawn and read back, mean of 30:")
  for (const shot of [
    { name: "no bounce", panel: "red", ambient: 0.15 },
    { name: "bounce", panel: "red", ambient: 0.15, bounce: true },
    { name: "reflections only", panel: "red", ambient: 0.15, reflects: true },
    { name: "reflections and bounce", panel: "red", ambient: 0.15, reflects: true, bounce: true },
    { name: "close, no bounce", panel: "red", ambient: 0.15, framing: "close" },
    { name: "close, bounce", panel: "red", ambient: 0.15, framing: "close", bounce: true },
  ] satisfies ReadonlyArray<Case>) {
    console.log(`  ${shot.name.padEnd(24)} ${(yield* timed(shot)).toFixed(2)} ms`)
  }
})

const quick = process.argv.includes("quick")
const stills = process.argv.find((arg) => arg.startsWith("--stills="))?.slice("--stills=".length)

/** Writes each case's picture, raw RGBA 640 by 360, into `directory`, for ffmpeg to turn into PNGs. */
const still = (directory: string, bounce: boolean) =>
  Effect.gen(function* () {
    for (const shot of cases) {
      const rgba = yield* draw(world({ ...shot, bounce }), 640, 360)
      const name = `${directory}/${shot.name.replaceAll(/[^a-z0-9]+/g, "-")}${bounce ? "-bounce" : ""}.rgba`
      yield* (yield* FileSystem.FileSystem).writeFile(name, rgba)
    }
  })

await Effect.runPromise(
  Effect.gen(function* () {
    if (stills !== undefined) {
      yield* still(stills, false)
      yield* still(stills, true)
      return
    }
    yield* measure(false)
    yield* measure(true)
    if (quick) return
    console.log("\nmoving, with bounce:")
    yield* motion
    yield* independent
    yield* timing
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)
