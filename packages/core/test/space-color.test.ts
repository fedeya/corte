import { source as spaceSource } from "../src/internal/space-source.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Space } from "corte-video"
import { services } from "../../../tests/support.ts"
import { spaceReady, shutter } from "../../../tests/space-support.ts"
import { PrepareId } from "../src/internal/sources.ts"

// Color in 3D: every color named comes in as sRGB and is lit as linear light, then encoded back
// as sRGB, through a curve when the world asks for one.

/** A texture `size` texels a side, black and white by turns, texel by texel. */
const checker = (size: number): Space.Texture => {
  const rgba = new Uint8Array(size * size * 4)
  for (let index = 0; index < size * size; index++) {
    const white = (index % size) % 2 === Math.floor(index / size) % 2
    rgba.set([white ? 255 : 0, white ? 255 : 0, white ? 255 : 0, 255], index * 4)
  }
  return { width: size, height: size, rgba }
}

const gray: Space.Texture = { width: 1, height: 1, rgba: new Uint8Array([128, 64, 200, 255]) }

const World = spaceSource("World", {
  meshes: { card: Space.plane({ width: 2, height: 2 }) },
  textures: { checker: checker(64), gray },
})

const camera: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } }

const drawn = (world: Omit<Space.World, "camera">) =>
  Effect.gen(function* () {
    const canvas = { width: 40, height: 40, rgba: new Uint8Array(40 * 40 * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, { camera, ...world })
    return (x: number, y: number) => [...canvas.rgba.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 3)]
  })

it.effect.skipIf(!spaceReady)("shows every color it's given as it's named, unlit or painted behind", () =>
  Effect.gen(function* () {
    for (const color of ["#000000", "#010203", "#0B1F3A", "#808080", "#E8574A", "#FFFFFF"]) {
      const at = yield* drawn({
        background: color,
        things: [{ mesh: "card", color, scale: 0.5, material: { unlit: true } }],
      })
      const named = [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16))
      expect(at(2, 2)).toEqual(named)
      expect(at(20, 20)).toEqual(named)
    }
    // A texture's colors too.
    const painted = yield* drawn({
      things: [{ mesh: "card", color: "#FFFFFF", texture: "gray", material: { unlit: true } }],
    })
    expect(painted(20, 20)).toEqual([128, 64, 200])
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lights in linear light: half the light shows as 188, not 128", () =>
  Effect.gen(function* () {
    // A white card the sun strikes at 60°: half the light it would face on.
    const at = yield* drawn({
      light: { direction: [Math.sin(Math.PI / 3), 0, Math.cos(Math.PI / 3)], ambient: 0 },
      things: [{ mesh: "card", color: "#FFFFFF" }],
    })
    for (const channel of at(20, 20)) expect(Math.abs(channel - 188)).toBeLessThanOrEqual(1)
    // In shadow, the default ambient light, 0.07, shows as 75, #4B4B4B; 0.2 as 124, #7C7C7C.
    for (const [ambient, shade] of [
      [undefined, 75],
      [0.2, 124],
    ] as const) {
      const shadowed = yield* drawn({
        light: { direction: [0, 0, -1], ...(ambient === undefined ? {} : { ambient }) },
        things: [{ mesh: "card", color: "#FFFFFF" }],
      })
      for (const channel of shadowed(20, 20)) expect(Math.abs(channel - shade)).toBeLessThanOrEqual(1)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("averages a texture's texels as light when it's seen small", () =>
  Effect.gen(function* () {
    // Sixty-four texels in ten pixels: each pixel is half white and half black light, 188.
    const at = yield* drawn({
      things: [{ mesh: "card", color: "#FFFFFF", texture: "checker", material: { unlit: true } }],
    })
    for (const channel of at(20, 20)) expect(Math.abs(channel - 188)).toBeLessThanOrEqual(3)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("rolls light past white off through a curve, when the world asks for one", () =>
  Effect.gen(function* () {
    const glowing = (tone?: "agx" | "neutral") =>
      drawn({
        background: "#FFFFFF",
        things: [{ mesh: "card", color: "#FF2000", scale: 0.5, material: { unlit: true, emission: 8 } }],
        ...(tone === undefined ? {} : { tone }),
      })
    // Without one, nine times the light of red clips to red, and white stays white.
    const clipped = yield* glowing()
    const [clippedRed = 0, , clippedBlue = 0] = clipped(20, 20)
    expect([clippedRed, clippedBlue]).toEqual([255, 0])
    expect(clipped(2, 2)).toEqual([255, 255, 255])
    for (const tone of ["agx", "neutral"] as const) {
      const curved = yield* glowing(tone)
      const [red = 0, green = 0, blue = 0] = curved(20, 20)
      // The brightest light washes toward white, as film's does: its blue, none in the red, rises.
      expect(blue).toBeGreaterThan(40)
      expect(red).toBeGreaterThan(green)
      // White itself rolls off below white.
      const [white = 0] = curved(2, 2)
      expect(white).toBeLessThan(250)
      expect(white).toBeGreaterThan(200)
    }
    // The two curves are their own.
    expect((yield* glowing("agx"))(2, 2)).not.toEqual((yield* glowing("neutral"))(2, 2))
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("shows colors through a curve as its docs say, and brightens them by stops", () =>
  Effect.gen(function* () {
    const shown = (color: string, look: Pick<Space.World, "tone" | "exposure">) =>
      drawn({ background: color, things: [], ...look }).pipe(Effect.map((at) => at(20, 20)))
    const hex = (channels: ReadonlyArray<number>) =>
      `#${channels.map((channel) => channel.toString(16).padStart(2, "0").toUpperCase()).join("")}`
    const near = (channels: ReadonlyArray<number>, color: string) => {
      const named = [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16))
      channels.forEach((channel, index) =>
        expect(Math.abs(channel - (named[index] ?? 0)), `${hex(channels)} ≈ ${color}`).toBeLessThanOrEqual(2),
      )
    }
    near(yield* shown("#FFFFFF", { tone: "agx" }), "#CACACA")
    near(yield* shown("#E8574A", { tone: "agx" }), "#CD7465")
    near(yield* shown("#FFFFFF", { tone: "neutral" }), "#F0F0F0")
    near(yield* shown("#808080", { tone: "neutral" }), "#747474")
    near(yield* shown("#202020", { tone: "neutral" }), "#040404")
    // A stop doubles the light: half of white, #BCBCBC, shows as white.
    near(yield* shown("#BCBCBC", { exposure: 1 }), "#FFFFFF")
    near(yield* shown("#FFFFFF", { exposure: -1 }), "#BCBCBC")
    // And brings white back up under AgX.
    near(yield* shown("#FFFFFF", { tone: "agx", exposure: 1 }), "#E0E0E0")
    // Light past what the picture holds, from the most exposure or a vast emission, shows as the
    // brightest light does under every curve, not as the black of a NaN.
    for (const tone of ["agx", "neutral"] as const) {
      for (const channel of yield* shown("#FFFFFF", { tone, exposure: 16 })) expect(channel).toBeGreaterThan(230)
      const blazing = yield* drawn({
        tone,
        things: [{ mesh: "card", color: "#FFFFFF", material: { unlit: true, emission: 1e30 } }],
      })
      for (const channel of blazing(20, 20)) expect(channel).toBeGreaterThan(230)
    }
    // Past 16 stops, light would run past what a float holds: refused.
    const overexposed = yield* Effect.flip(shown("#FFFFFF", { tone: "neutral", exposure: 128 }))
    expect(overexposed.message).toContain("exposure")
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("refuses a shutter whose moments ask for different curves", () =>
  Effect.gen(function* () {
    const canvas = { width: 4, height: 4, rgba: new Uint8Array(64) }
    const source = yield* World[PrepareId]
    for (const look of [{ tone: "agx" as const }, { exposure: 1 }]) {
      const mixed = shutter({ samples: 2 }, (offset) => ({ camera, things: [], ...(offset > 0 ? look : {}) }))
      const refused = yield* Effect.flip(source.fill(canvas, mixed))
      expect(refused.message).toContain("same tone and exposure")
    }
  }).pipe(Effect.provide(services)),
)
