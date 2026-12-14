import { layerMaps } from "../src/engine/layers.ts"
import { source as spaceSource } from "../src/engine/source.ts"
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Film, Movie, Space, Video } from "corte-video"
import { Inter, services } from "../../../tests/support.ts"
import { spaceReady } from "../../../tests/space-support.ts"
import { png } from "../../../tests/fixtures/gltf-surfaces.ts"
import { PrepareId } from "../../core/src/pixels/sources.ts"

// Anisotropy, thin film, sheen and dispersion: each drawn against the same world without it, by
// what it does to the picture, and each left out exactly when it's off.

const ball = Space.sphere({ radius: 1, segments: 64, rings: 32 })
const whole = ball.triangles.length / 3
const weak = { ...ball, surfaces: [{ triangles: whole, anisotropyMap: png([128, 255, 0, 255]) }] }
const strong = { anisotropy: { strength: 1 } }
const combined = Space.combine([{ mesh: weak, material: strong }])
const checkered = {
  ...ball,
  surfaces: [{ triangles: whole, sheenColorMap: png([0, 0, 0, 255], [255, 255, 255, 255]) }],
}
const filmMap = (minimum: number): Space.Mesh => ({
  ...ball,
  surfaces: [
    { triangles: whole, iridescenceThickness: [minimum, 400], iridescenceThicknessMap: png([255, 0, 255, 255]) },
  ],
})
const sheetMesh = Space.plane({ width: 3, height: 3 })
const meshes = {
  noFilm: filmMap(0),
  thinFilm: filmMap(240),
  weak,
  combined,
  nested: Space.combine([{ mesh: combined, material: { anisotropy: { rotation: 0 } } }]),
  // Sample on the seam between black and white and far enough away to read the last mip.
  seam: { ...checkered, uvs: new Float32Array((ball.positions.length / 3) * 2).fill(0.5) },
  distant: { ...checkered, uvs: Float32Array.from(ball.uvs ?? [], (value) => value * 1024) },
  ball,
  // The same ball, its highlights' direction said pixel by pixel: up the picture, at full strength.
  drawnUp: { ...ball, surfaces: [{ triangles: whole, anisotropyMap: png([128, 255, 255, 255]) }] },
  // Its sheen's colors pixel by pixel, red on the left of its picture and blue on the right.
  halves: { ...ball, surfaces: [{ triangles: whole, sheenColorMap: png([255, 0, 0, 255], [0, 0, 255, 255]) }] },
  pane: sheetMesh,
  diagonal: {
    ...Space.combine([{ mesh: sheetMesh }]),
    surfaces: [{ triangles: 2, anisotropyMap: png([255, 255, 255, 255]) }],
  },
  // A window in one picture: the left half of its picture lets light through, the right is frame.
  window: {
    ...Space.combine([{ mesh: Space.plane({ width: 3, height: 3 }) }]),
    surfaces: [
      {
        triangles: 2,
        material: { transmission: 1, roughness: 0, thickness: 0 },
        transmissionMap: png([255, 0, 0, 255], [0, 0, 0, 255]),
      },
    ],
  },
  stripe: Space.plane({ width: 0.4, height: 4 }),
}
const World = spaceSource("Layers", { meshes })

const size = 96
const drawn = (shot: Space.World) =>
  Effect.gen(function* () {
    const canvas = { width: size, height: size, rgba: new Uint8Array(size * size * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, shot)
    const at = (x: number, y: number) => [...canvas.rgba.subarray((y * size + x) * 4, (y * size + x) * 4 + 3)]
    return { rgba: canvas.rgba, at }
  })

const front: Space.Camera = { position: [0, 0, 5], projection: { kind: "orthographic", height: 2.4 } }
const dark = { kind: "gradient", zenith: "#000000", horizon: "#000000", ground: "#000000" } as const
/** A metal ball in the dark, lit by one lamp up and to the right of the camera. */
const lamped = (material: Space.Material): Space.World => ({
  camera: front,
  light: { direction: [0, 0, 1], ambient: 0, color: "#000000" },
  sky: dark,
  lights: [{ kind: "point", position: [1.2, 1.2, 4], color: "#FFFFFF", intensity: 6, range: 50 }],
  things: [{ mesh: "ball", color: "#D0D0D0", material: { metalness: 1, roughness: 0.3, ...material } }],
})

/** How far the bright pixels reach across the picture and up it. */
const spread = (picture: { readonly at: (x: number, y: number) => ReadonlyArray<number> }, above: number) => {
  let [left, right, top, bottom] = [size, -1, size, -1]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r = 0, g = 0, b = 0] = picture.at(x, y)
      if (r + g + b > above) {
        ;[left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)]
      }
    }
  }
  return { across: right - left + 1, up: bottom - top + 1 }
}

it.effect.skipIf(!spaceReady)("draws a thing exactly as before when its layers are there and off", () =>
  Effect.gen(function* () {
    const plain = yield* drawn(lamped({}))
    const off = yield* drawn(
      lamped({ anisotropy: { strength: 0 }, iridescence: { strength: 0 }, sheen: { strength: 0 }, dispersion: 0 }),
    )
    expect(off.rgba).toEqual(plain.rgba)
    // A matte thing has no glints to stretch or color, so its anisotropy and film change nothing.
    const matte = yield* drawn({ ...lamped({ matte: true }) })
    const ignored = yield* drawn(lamped({ matte: true, anisotropy: { strength: 1 }, iridescence: { thickness: 300 } }))
    expect(ignored.rgba).toEqual(matte.rgba)
    // The same world drawn twice is the same picture.
    const again = yield* drawn(lamped({ anisotropy: { strength: 0.8 }, iridescence: {}, sheen: {} }))
    const twice = yield* drawn(lamped({ anisotropy: { strength: 0.8 }, iridescence: {}, sheen: {} }))
    expect(twice.rgba).toEqual(again.rgba)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("stretches a highlight along the tangent, turned by its rotation or its map", () =>
  Effect.gen(function* () {
    const round = spread(yield* drawn(lamped({})), 300)
    expect(Math.abs(round.across - round.up)).toBeLessThanOrEqual(3)
    // A sphere's tangent runs round it, as its texture's u does: the highlight runs across.
    const along = spread(yield* drawn(lamped({ anisotropy: { strength: 0.9 } })), 300)
    expect(along.across).toBeGreaterThan(along.up * 1.5)
    const turned = spread(yield* drawn(lamped({ anisotropy: { strength: 0.9, rotation: 90 } })), 300)
    expect(turned.up).toBeGreaterThan(turned.across * 1.5)
    // A map that says up the picture is the rotation of a quarter turn.
    const said = yield* drawn(lamped({ anisotropy: { strength: 1, rotation: 90 } }))
    const mapped = yield* drawn({
      ...lamped({ anisotropy: {} }),
      things: [
        { ...lamped({}).things[0]!, mesh: "drawnUp", material: { metalness: 1, roughness: 0.3, anisotropy: {} } },
      ],
    })
    // Up to the half a level the map's 128 misses the middle of its range by.
    let [most, total] = [0, 0]
    for (let i = 0; i < said.rgba.length; i++) {
      const apart = Math.abs((said.rgba[i] ?? 0) - (mapped.rgba[i] ?? 0))
      ;[most, total] = [Math.max(most, apart), total + apart]
    }
    expect(most).toBeLessThanOrEqual(12)
    expect(total / said.rgba.length).toBeLessThan(0.5)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps diagonal anisotropy aligned with the texture on both faces", () =>
  Effect.gen(function* () {
    // Move the camera and lamp together behind the sheet. The same point on it now
    // lies at the opposite horizontal pixel, with the same light on its grooves.
    const render = (mesh: string, side: number, scaleX: number) =>
      drawn({
        ...lamped({}),
        camera: { ...front, position: [0, 0, side * 5] as const },
        lights: [{ kind: "point", position: [0, 0, side * 2], color: "#FFFFFF", intensity: 0.25, range: 50 }],
        things: [
          {
            mesh,
            scale: [scaleX, 1, 1],
            color: "#D0D0D0",
            material: {
              metalness: 1,
              roughness: 0.3,
              anisotropy: { strength: 0.9, rotation: mesh === "pane" ? 45 : 0 },
            },
          },
        ],
      })
    for (const mesh of ["pane", "diagonal"]) {
      for (const scaleX of [1, -1]) {
        const face = yield* render(mesh, 1, scaleX)
        const back = yield* render(mesh, -1, scaleX)
        const along = brightness(face, 68, 68)
        const across = brightness(face, 27, 68)
        expect(Math.abs(along - across)).toBeGreaterThan(100)
        expect(Math.abs(brightness(back, 27, 68) - along)).toBeLessThanOrEqual(3)
        expect(Math.abs(brightness(back, 68, 68) - across)).toBeLessThanOrEqual(3)
      }
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("keeps the mapped direction and a uniform strength through repeated combinations", () =>
  Effect.gen(function* () {
    const render = (mesh: string, material: Space.Material) => {
      const world = lamped(material)
      return drawn({ ...world, things: [{ ...world.things[0]!, mesh }] })
    }
    const reference = yield* render("weak", strong)
    expect(reference.rgba).toEqual((yield* render("drawnUp", { anisotropy: {} })).rgba)
    expect(reference.rgba).not.toEqual((yield* render("weak", { anisotropy: {} })).rgba)
    for (const mesh of ["combined", "nested"]) {
      expect((yield* render(mesh, {})).rgba).toEqual(reference.rgba)
    }
  }).pipe(Effect.provide(services)),
)

/** A white ball under a white sky, reflecting it. */
const sky = (material: Space.Material): Space.World => ({
  camera: front,
  light: { direction: [0, 0, 1], ambient: 1, color: "#000000" },
  sky: { kind: "gradient", zenith: "#FFFFFF", horizon: "#FFFFFF", ground: "#FFFFFF" },
  things: [{ mesh: "ball", color: "#202020", material: { roughness: 0.1, ...material } }],
})
/** How far apart a picture's channels are over the ball, at most. */
const colorful = (picture: { readonly at: (x: number, y: number) => ReadonlyArray<number> }) => {
  let most = 0
  for (let y = 12; y < 84; y++) {
    for (let x = 12; x < 84; x++) {
      const [r = 0, g = 0, b = 0] = picture.at(x, y)
      most = Math.max(most, Math.max(r, g, b) - Math.min(r, g, b))
    }
  }
  return most
}

it.effect.skipIf(!spaceReady)("removes the film at zero thickness, including a zero from a map", () =>
  Effect.gen(function* () {
    const render = (mesh: string, material: Space.Material) =>
      drawn({ ...sky({}), things: [{ mesh, color: "#606060", material }] })
    for (const base of [{}, { roughness: 0.25 }, { metalness: 1 }, { sheen: { strength: 0.4 } }]) {
      const bare = yield* render("ball", base)
      const zero = yield* render("ball", { ...base, iridescence: { thickness: 0 } })
      const mapped = yield* render("noFilm", { ...base, iridescence: {} })
      expect(zero.rgba).toEqual(bare.rgba)
      expect(mapped.rgba).toEqual(bare.rgba)
    }
    // A zero texel chooses the range's minimum, which can still be a real film.
    const thin = yield* render("thinFilm", { iridescence: {} })
    expect(thin.rgba).toEqual((yield* render("ball", { iridescence: { thickness: 240 } })).rgba)
    expect(colorful(thin)).toBeGreaterThan(10)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("colors a reflection by a thin film's thickness and the angle it's seen at", () =>
  Effect.gen(function* () {
    const grey = yield* drawn(sky({}))
    expect(colorful(grey)).toBeLessThanOrEqual(2)
    const film = yield* drawn(sky({ iridescence: { thickness: 380, ior: 1.33 } }))
    expect(colorful(film)).toBeGreaterThan(20)
    // Thicker, the colors move.
    const thicker = yield* drawn(sky({ iridescence: { thickness: 560, ior: 1.33 } }))
    let moved = 0
    for (let y = 12; y < 84; y++) {
      for (let x = 12; x < 84; x++) {
        const [a = [], b = []] = [film.at(x, y), thicker.at(x, y)]
        moved = Math.max(moved, ...a.map((channel, index) => Math.abs(channel - (b[index] ?? 0))))
      }
    }
    expect(moved).toBeGreaterThan(20)
    // Half the film is half way between none and all of it.
    const half = yield* drawn(sky({ iridescence: { thickness: 380, ior: 1.33, strength: 0.5 } }))
    expect(colorful(half)).toBeLessThan(colorful(film))
    expect(colorful(half)).toBeGreaterThan(colorful(grey))
  }).pipe(Effect.provide(services)),
)

const linear = (channel: number) => {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

it.effect.skipIf(!spaceReady)("reflects the film on an index-one base even over a transparent background", () =>
  Effect.gen(function* () {
    const film = { ior: 1.33, thickness: 380 }
    const pane = (material: Space.Material) => ({
      mesh: "pane",
      color: "#000000",
      material: { ior: 1, roughness: 0.5, ...material },
    })
    // A black base matched to air has neither diffuse light nor its own reflection.
    for (const lighting of [sky({}), lamped({})]) {
      const bare = yield* drawn({ ...lighting, things: [pane({})] })
      const coated = yield* drawn({ ...lighting, things: [pane({ iridescence: film })] })
      expect(colorful(bare)).toBe(0)
      expect(colorful(coated)).toBeGreaterThan(20)
    }
    // With nothing behind the film its reflection must survive compositing over black.
    const clear = (ior: number, strength: number) =>
      drawn({
        ...sky({}),
        sky: { kind: "gradient", zenith: "white", horizon: "white", ground: "white", shown: false },
        things: [pane({ transmission: 1, iridescence: { ...film, ior, strength } })],
      })
    const alpha = (picture: { readonly rgba: Uint8Array }) => picture.rgba[(48 * size + 48) * 4 + 3]!
    const full = yield* clear(film.ior, 1)
    expect(alpha(full)).toBeGreaterThan(5)
    expect(colorful(full)).toBeGreaterThan(20)
    expect(Math.abs(alpha(yield* clear(film.ior, 0.5)) - alpha(full) / 2)).toBeLessThanOrEqual(1)
    expect(alpha(yield* clear(film.ior, 0))).toBe(0)
    expect(alpha(yield* clear(1, 1))).toBe(0)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("colors direct reflections at the angle halfway between the light and the eye", () =>
  Effect.gen(function* () {
    // On black there is only the reflection. Its intensity depends on the lobe, its hue on the film.
    const pane = { mesh: "pane", color: "#000000", material: { roughness: 0.65, iridescence: { thickness: 560 } } }
    const hue = (picture: { readonly at: (x: number, y: number) => ReadonlyArray<number> }) => {
      const light = picture.at(48, 48).map(linear)
      const sum = light.reduce((total, channel) => total + channel, 0)
      return light.map((channel) => channel / sum)
    }
    // A light 60 degrees from the eye gives the same film color as the sky seen at 30 degrees.
    const reference = hue(yield* drawn({ ...sky({}), things: [{ ...pane, rotation: [0, 30, 0] }] }))
    const sun = hue(
      yield* drawn({
        camera: front,
        sky: dark,
        light: { direction: [Math.sqrt(3), 0, 1], ambient: 0 },
        exposure: 3,
        things: [pane],
      }),
    )
    const lamp = hue(
      yield* drawn({
        ...lamped({}),
        lights: [{ kind: "point", position: [Math.sqrt(3) * 5, 0, 5], color: "#FFFFFF", intensity: 10, range: 100 }],
        things: [{ ...pane, material: { ...pane.material, anisotropy: { strength: 0.4 } } }],
      }),
    )
    for (const actual of [sun, lamp]) {
      for (const [index, channel] of actual.entries()) expect(Math.abs(channel - reference[index]!)).toBeLessThan(0.035)
    }
  }).pipe(Effect.provide(services)),
)

/** A dark ball lit from behind and to its side, as fabric's fuzz catches a rim light. */
const rim = (material: Space.Material, mesh = "ball"): Space.World => ({
  camera: front,
  light: { direction: [1, 0.3, -1], ambient: 0.15 },
  sky: { kind: "gradient", zenith: "#808080", horizon: "#808080", ground: "#808080" },
  things: [{ mesh, color: "#200810", material: { matte: true, ...material } }],
})
const brightness = (picture: { readonly at: (x: number, y: number) => ReadonlyArray<number> }, x: number, y: number) =>
  picture.at(x, y).reduce((sum, channel) => sum + channel, 0)

it("resizes sheen RGB in linear light while preserving roughness and the other layers as data", () => {
  const color = { width: 2, height: 1, rgba: Uint8Array.of(0, 128, 255, 0, 255, 128, 0, 0) }
  const data = { width: 3, height: 1, rgba: new Uint8Array(12).fill(128) }
  const packed = layerMaps({ sheenColor: color, sheenRoughness: data, anisotropy: data })
  expect(packed?.rgba.slice(16, 20)).toEqual(Uint8Array.of(128, 128, 128, 255))
  expect(packed?.rgba.slice(28, 32)).toEqual(Uint8Array.of(128, 55, 128, 128))
})

it.effect.skipIf(!spaceReady)("averages black and white sheen to half the light at a seam and in the last mip", () =>
  Effect.gen(function* () {
    const half = yield* drawn(rim({ sheen: { roughness: 0.4, strength: 0.5 } }))
    for (const mesh of ["seam", "distant"]) {
      const mapped = yield* drawn(rim({ sheen: { roughness: 0.4 } }, mesh))
      let most = 0
      for (const [i, level] of mapped.rgba.entries()) most = Math.max(most, Math.abs(level - (half.rgba[i] ?? 0)))
      expect(most).toBeLessThanOrEqual(2)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lights a sheen at the edges, where the fibres catch light, and less face on", () =>
  Effect.gen(function* () {
    const bare = yield* drawn(rim({}))
    const velvet = yield* drawn(rim({ sheen: { color: "#FFFFFF", roughness: 0.4 } }))
    // The most it adds is near the edge toward the light; face on, much less.
    let [edge, x, y] = [0, 0, 0]
    for (let row = 0; row < 96; row++) {
      for (let column = 0; column < 96; column++) {
        const added = brightness(velvet, column, row) - brightness(bare, column, row)
        if (added > edge) [edge, x, y] = [added, column, row]
      }
    }
    const middle = brightness(velvet, 48, 48) - brightness(bare, 48, 48)
    expect(Math.hypot(x - 48, y - 48)).toBeGreaterThan(36)
    expect(x).toBeGreaterThan(48)
    expect(edge).toBeGreaterThan(100)
    expect(edge).toBeGreaterThan(middle * 3)
    // Colored as it says, and less at half strength.
    const rose = yield* drawn(rim({ sheen: { color: "#FF0000", roughness: 0.4 } }))
    const [red = 0, green = 0] = rose.at(x, y)
    expect(red - green).toBeGreaterThan(40)
    const half = yield* drawn(rim({ sheen: { color: "#FFFFFF", roughness: 0.4, strength: 0.5 } }))
    expect(brightness(half, x, y)).toBeLessThan(brightness(velvet, x, y))
    expect(brightness(half, x, y)).toBeGreaterThan(brightness(bare, x, y))
    // A sheen's colors from its map, read as sRGB: red on one half of its picture, blue on the other.
    const mapped = yield* drawn(rim({ sheen: { roughness: 0.4 } }, "halves"))
    const [mappedRed = 0, , mappedBlue = 0] = mapped.at(x, y)
    expect(Math.abs(mappedRed - mappedBlue)).toBeGreaterThan(20)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lets the same share through a sheen over clear and opaque backgrounds", () =>
  Effect.gen(function* () {
    // Only the sheen sends red to the eye. Blue comes solely from behind the pane.
    const render = (strength: number, opaque: boolean) =>
      drawn({
        ...sky({}),
        sky: { kind: "gradient", zenith: "white", horizon: "white", ground: "white", shown: false },
        ...(opaque ? { background: "#0000FF" } : {}),
        things: [
          {
            mesh: "pane",
            rotation: [0, 80, 0],
            color: "white",
            material: { transmission: 1, ior: 1, sheen: { color: "#FF0000", strength } },
          },
        ],
      })
    for (const strength of [0, 0.5, 1]) {
      const clear = yield* render(strength, false)
      const blue = yield* render(strength, true)
      const alpha = clear.rgba[(48 * size + 48) * 4 + 3]! / 255
      if (strength === 0) expect(alpha).toBe(0)
      else expect(alpha).toBeGreaterThan(0.02)
      const [red = 0, , transmitted = 0] = blue.at(48, 48)
      expect(Math.abs(linear(red) - linear(clear.at(48, 48)[0]!) * alpha)).toBeLessThan(0.01)
      expect(Math.abs(linear(transmitted) - (1 - alpha))).toBeLessThan(0.01)
    }
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("splits the view through clear glass into colors by its dispersion", () =>
  Effect.gen(function* () {
    const behind = (material: Space.Material): Space.World => ({
      camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } },
      light: false,
      sky: dark,
      things: [
        { mesh: "stripe", position: [0, 0, -2], color: "#FFFFFF", material: { unlit: true } },
        {
          mesh: "pane",
          rotation: [0, 50, 0],
          color: "#FFFFFF",
          material: { transmission: 1, roughness: 0, thickness: 1.5, ior: 1.6, ...material },
        },
      ],
    })
    const fringe = (picture: { readonly at: (x: number, y: number) => ReadonlyArray<number> }) => {
      let most = 0
      for (let x = 0; x < size; x++) {
        const [r = 0, , b = 0] = picture.at(x, 48)
        most = Math.max(most, Math.abs(r - b))
      }
      return most
    }
    const clear = yield* drawn(behind({}))
    expect(fringe(clear)).toBeLessThanOrEqual(3)
    const prism = yield* drawn(behind({ dispersion: 2 }))
    expect(fringe(prism)).toBeGreaterThan(80)
    // At either edge only one of the outer rays sees the opaque stripe. That ray alone
    // must cover the pixel even when the green ray sees the transparent background.
    const split = behind({ dispersion: 12 })
    const opaque = yield* drawn(split)
    const transparent = yield* drawn({ ...split, sky: { ...dark, shown: false } })
    // Compositing the straight RGBA over black must recover the opaque render,
    // including the partially covered pixels at both ends of the stripe.
    for (const channel of [0, 2]) {
      let fringePixels = 0
      for (let x = 0; x < size; x++) {
        const rgb = opaque.at(x, 48)
        if (rgb[channel]! > 150 && rgb[1]! < 5) fringePixels++
        const alpha = transparent.rgba[(48 * size + x) * 4 + 3]! / 255
        const overBlack = linear(transparent.at(x, 48)[channel]!) * alpha
        expect(Math.abs(overBlack - linear(rgb[channel]!))).toBeLessThan(0.012)
      }
      expect(fringePixels).toBeGreaterThan(0)
    }
    // Without a thickness to bend through, nothing parts.
    const sheet = yield* drawn(behind({ dispersion: 2, thickness: 0 }))
    expect(fringe(sheet)).toBeLessThanOrEqual(3)
  }).pipe(Effect.provide(services)),
)

it.effect.skipIf(!spaceReady)("lets light through only where a surface's transmission map says", () =>
  Effect.gen(function* () {
    const through = (mesh: string): Space.World => ({
      camera: { position: [0, 0, 5], projection: { kind: "orthographic", height: 4 } },
      light: false,
      sky: { kind: "gradient", zenith: "#606060", horizon: "#606060", ground: "#606060" },
      things: [
        { mesh: "stripe", position: [0, 0, -2], scale: [10, 1, 1], color: "#FF0000", material: { unlit: true } },
        {
          mesh,
          color: "#FFFFFF",
          ...(mesh === "pane" ? { material: { transmission: 1, roughness: 0, thickness: 0 } } : {}),
        },
      ],
    })
    const glass = yield* drawn(through("pane"))
    const window = yield* drawn(through("window"))
    // A transmission said on the thing is that all over, and its map goes unread.
    const said = yield* drawn({
      ...through("window"),
      things: [through("window").things[0]!, { mesh: "window", color: "#FFFFFF", material: { transmission: 1 } }],
    })
    expect(said.at(66, 48)[0]! - said.at(66, 48)[1]!).toBeGreaterThan(100)
    // Through the left of the window the red behind shows, as through glass; the right is frame.
    const [leftRed = 0, leftGreen = 0] = window.at(30, 48)
    const [rightRed = 0, rightGreen = 0] = window.at(66, 48)
    expect(leftRed - leftGreen).toBeGreaterThan(100)
    expect(Math.abs(rightRed - rightGreen)).toBeLessThanOrEqual(3)
    expect(glass.at(66, 48)[0]! - glass.at(66, 48)[1]!).toBeGreaterThan(100)
  }).pipe(Effect.provide(services)),
)

const h = Space.tags
const prepare = (scene: Space.Picture) => {
  const Shot = Video.view({ name: "Layers", view: (v) => v.space(scene) })
  return Film.prepare(
    Film.make({
      video: { width: 64, height: 64, fps: 24 },
      defaultFont: Inter,
      timeline: () => Film.shot(Shot, { length: "1 second" }),
    }),
  )
}

it.effect("inspects each surface's layers as they resolve, and dispersion only where it can show", () =>
  Effect.gen(function* () {
    const { uvs: _, tangents: __, ...bare } = Space.box()
    const film = yield* prepare(
      h.world.camera(front).children(
        h.sphere.material({ iridescence: { thickness: 0 } }),
        h.sphere.material({ metalness: 1, anisotropy: { strength: 0.5, rotation: 30 } }),
        h.mesh(bare).material({ metalness: 1, anisotropy: {} }),
        h.box.material({ iridescence: { ior: 1.4 }, sheen: { color: "#FF0000", strength: 0.5 } }),
        h.box.material({ transmission: 1, thickness: 0.5, dispersion: 0.4 }),
        h.box.material({ transmission: 1, dispersion: 0.4 }),
        // Matte: no glints for anisotropy or a film, but its sheen stays.
        h.box.material({ matte: true, anisotropy: {}, iridescence: {}, sheen: {} }),
      ),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.layers ?? [])).toMatchObject([
      { anisotropy: { strength: 0.5, rotation: 30, along: "tangent" } },
      { anisotropy: { strength: 1, rotation: 0, along: "none" } },
      {
        iridescence: { strength: 1, ior: 1.4, thickness: 400 },
        sheen: { color: "#FF0000", strength: 0.5, roughness: 0.5 },
      },
      {
        sheen: { color: "#FFFFFF", strength: 1, roughness: 0.5 },
        ignored: [
          { layer: "anisotropy", because: "matte" },
          { layer: "iridescence", because: "matte" },
        ],
      },
    ])
    expect(layout.flatMap((n) => n.optics ?? [])).toMatchObject([
      { dispersion: 0.4, effectiveDispersion: 0.4 },
      { dispersion: 0.4, effectiveDispersion: 0 },
    ])
  }).pipe(Effect.provide(services)),
)

it.effect("merges a layer's fields across setters, and takes one back given as undefined", () =>
  Effect.gen(function* () {
    const cushion = h.box
      .material({ matte: true, sheen: { color: "#FF0000", roughness: 0.3 } })
      .material({ sheen: { roughness: 0.6 } })
    const film = yield* prepare(
      h.world
        .camera(front)
        .children(cushion, cushion.material({ sheen: { color: undefined } }), cushion.material({ sheen: undefined })),
    )
    const { layout } = yield* Movie.inspect(film, Film.FrameIndex.make(0))
    expect(layout.flatMap((n) => n.layers ?? []).map(({ sheen }) => sheen)).toEqual([
      { color: "#FF0000", strength: 1, roughness: 0.6 },
      { color: "#FFFFFF", strength: 1, roughness: 0.6 },
    ])
  }).pipe(Effect.provide(services)),
)

it("rejects layers out of range at the material boundary", () => {
  for (const bad of [
    { anisotropy: { strength: 1.5 } },
    { anisotropy: { rotation: Infinity } },
    { iridescence: { ior: 0.9 } },
    { iridescence: { thickness: -1 } },
    { iridescence: { strength: -0.1 } },
    { sheen: { color: "not a color" } },
    { sheen: { color: "#FF000080" } },
    { sheen: { roughness: 2 } },
    { dispersion: -1 },
  ]) {
    expect(Schema.is(Space.Material)(bad)).toBe(false)
  }
  expect(
    Schema.is(Space.Material)({
      anisotropy: { strength: 1, rotation: -45 },
      iridescence: { strength: 0.5, ior: 1.33, thickness: 0 },
      sheen: { color: "rebeccapurple", strength: 0.2, roughness: 0 },
      dispersion: 2.5,
    }),
  ).toBe(true)
})
