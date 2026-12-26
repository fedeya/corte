import type { Material, Surface, Texture } from "@corte/core/Space"
import { linearChannels } from "@corte/core/internal/space-engine"
import { toLinear } from "@corte/runtime/Color"
import type * as V from "@corte/runtime/Vector"
import { LayerMaps, Optics } from "../internal/generated/space-native.ts"
import * as M from "./math.ts"
import { packedGrid, plainScattering, strengthOf } from "./surfaces.ts"

// What a thing's material says over its base, worked out once for drawing and inspection: how far
// its highlights stretch and which way, the thin film over it, its sheen, and how much the light
// through it splits. layers.wgsl reads the rows `layerRows` writes; dispersion.wgsl the optics
// block's.

/** The film's thickness without a word or a map on it, as glTF has it: its thickest. */
const filmThickness = 400
/** The film's thinnest and thickest that a thickness map spans when its surface says neither. */
const filmRange = [100, 400] as const

/** A surface's own: what its layer maps and colors say, as a run of a mesh holds them. */
export type Own = Pick<
  Surface,
  | "anisotropyMap"
  | "anisotropyDirectionOnly"
  | "iridescenceMap"
  | "iridescenceThicknessMap"
  | "iridescenceThickness"
  | "sheenColor"
  | "sheenColorMap"
  | "sheenRoughnessMap"
  | "transmissionMap"
  | "thicknessMap"
>

/** Which of a surface's layer maps it has (`LayerMaps`), before what a thing says over them. */
export const mapsOf = (own: Own) =>
  (own.anisotropyMap === undefined
    ? 0
    : LayerMaps.anisotropy | (own.anisotropyDirectionOnly ? 0 : LayerMaps.anisotropyStrength)) |
  (own.iridescenceMap === undefined ? 0 : LayerMaps.iridescence) |
  (own.iridescenceThicknessMap === undefined ? 0 : LayerMaps.iridescenceThickness) |
  (own.sheenColorMap === undefined ? 0 : LayerMaps.sheenColor) |
  (own.sheenRoughnessMap === undefined ? 0 : LayerMaps.sheenRoughness) |
  (own.transmissionMap === undefined ? 0 : LayerMaps.transmission) |
  (own.thicknessMap === undefined ? 0 : LayerMaps.thickness)

/**
 * The maps of `maps` a thing reads: all but those whose number its own `outer` material says all
 * over. Its anisotropy's rotation turns the map's directions, and its sheen's color tints the
 * map's colors, as a thing's `color` tints its texture: both stay read.
 */
export const readsOf = (maps: number, outer: Material | undefined) =>
  maps &
  (LayerMaps.anisotropy |
    LayerMaps.sheenColor |
    (outer?.anisotropy?.strength === undefined ? LayerMaps.anisotropyStrength : 0) |
    (outer?.iridescence?.strength === undefined ? LayerMaps.iridescence : 0) |
    (outer?.iridescence?.thickness === undefined ? LayerMaps.iridescenceThickness : 0) |
    (outer?.sheen?.roughness === undefined ? LayerMaps.sheenRoughness : 0) |
    (outer?.transmission === undefined ? LayerMaps.transmission : 0) |
    (outer?.thickness === undefined ? LayerMaps.thickness : 0))

/** What a material's layers come to on a surface, each at none when it has none. */
export interface Resolved {
  readonly anisotropy: { readonly strength: number; readonly rotation: number }
  readonly iridescence: {
    readonly strength: number
    readonly ior: number
    readonly thickness: readonly [number, number]
  }
  /** Its sheen's color in linear light, times its strength, and its roughness. */
  readonly sheen: { readonly color: V.Vec; readonly roughness: number }
  readonly dispersion: number
}

/**
 * The layers `material` gives a surface whose own colors and ranges are `own`, reading the maps in
 * `reads`: none on an unlit one, and no anisotropy or film on a matte one, which doesn't shine.
 */
export const resolve = (material: Material | undefined, own: Own, reads: number): Resolved => {
  const unlit = material?.unlit === true
  const matte = material?.matte === true
  const anisotropy = unlit || matte ? 0 : strengthOf(material?.anisotropy)
  const sheen = unlit ? 0 : strengthOf(material?.sheen)
  const said = material?.iridescence?.thickness
  const thickness: readonly [number, number] =
    said !== undefined
      ? [said, said]
      : (reads & LayerMaps.iridescenceThickness) !== 0
        ? (own.iridescenceThickness ?? filmRange)
        : [filmThickness, filmThickness]
  const iridescence =
    unlit || matte || (thickness[0] === 0 && thickness[1] === 0) ? 0 : strengthOf(material?.iridescence)
  const color = material?.sheen?.color === undefined ? (own.sheenColor ?? [1, 1, 1]) : M.linear(material.sheen.color)
  return {
    anisotropy: { strength: anisotropy, rotation: material?.anisotropy?.rotation ?? 0 },
    iridescence: { strength: iridescence, ior: material?.iridescence?.ior ?? 1.3, thickness },
    sheen: {
      color: [color[0] * sheen, color[1] * sheen, color[2] * sheen],
      roughness: material?.sheen?.roughness ?? 0.5,
    },
    dispersion: material?.dispersion ?? 0,
  }
}

/** Whether a surface has any layer to draw. */
export const layered = ({ anisotropy, iridescence, sheen }: Resolved) =>
  anisotropy.strength > 0 || iridescence.strength > 0 || sheen.color.some((channel) => channel > 0)

/** The maps that scale what passes through a surface, which its layers' row carries for its optics. */
export const volume = LayerMaps.transmission | LayerMaps.thickness

/** The palette row layers.wgsl reads a surface's layers from, sixteen floats. */
export const layerRows = ({ anisotropy, iridescence, sheen }: Resolved, reads: number): ReadonlyArray<number> => {
  const turn = (anisotropy.rotation * Math.PI) / 180
  return [
    anisotropy.strength,
    Math.cos(turn),
    Math.sin(turn),
    reads,
    iridescence.strength,
    iridescence.ior,
    iridescence.thickness[0],
    iridescence.thickness[1],
    sheen.color[0],
    sheen.color[1],
    sheen.color[2],
    sheen.roughness,
    0,
    0,
    0,
    0,
  ]
}

/**
 * A thing's optics block, sixteen floats, as scene.wgsl reads it: the rows that turn its normals,
 * scaled to measure distances along its refracted ray (`axes`, zeros where nothing passes), its
 * dispersion, the row of its layers or -1, what it lets through, its index, the thickness light
 * crosses, and what it says (`Optics`).
 */
export const opticsBlock = (options: {
  readonly axes: ReadonlyArray<number> | undefined
  readonly dispersion: number
  readonly layers: number
  readonly transmission: number
  readonly ior: number
  readonly thickness: number
  readonly shiny: boolean
  readonly matte: boolean
  /** Whether a volume row (`volumeRow`) follows the block. */
  readonly volume?: boolean
}): ReadonlyArray<number> => {
  const a = (index: number) => options.axes?.[index] ?? 0
  return [
    a(0),
    a(1),
    a(2),
    options.dispersion,
    a(3),
    a(4),
    a(5),
    options.layers,
    a(6),
    a(7),
    a(8),
    0,
    options.transmission,
    options.ior,
    options.thickness,
    (options.shiny ? Optics.shiny : 0) |
      (options.matte ? Optics.matte : 0) |
      (options.layers >= 0 ? Optics.layers : 0) |
      (options.volume === true ? Optics.volume : 0),
  ]
}

/** Keep the extinction finite for an exactly black channel. */
const leastThrough = 1e-4

type Volume = NonNullable<Material["volume"]>

const channelsOf = (color: string): V.Vec => linearChannels(color) ?? M.linear(color)
const none: V.Vec = [0, 0, 0]
// A distance too short for the GPU's numbers is as good as this many times a unit.
const most = 1e30
const each = (color: V.Vec, one: (channel: number) => number): V.Vec => [one(color[0]), one(color[1]), one(color[2])]

/**
 * How much of each color a volume takes and scatters a unit of the world's length, of what's there,
 * and none by a part that's off: white light is its absorption's `color` after its `distance`, as
 * glTF's attenuation says it, and the strongest channel of its scattering's `tint` is scattered once
 * each `distance` on average.
 */
export const coefficientsOf = ({ absorption, scattering }: Volume) => {
  const strongest = (color: V.Vec) => each(color, (channel) => channel / Math.max(...color))
  return {
    absorption:
      absorption === undefined || absorption === false
        ? none
        : each(channelsOf(absorption.color), (through) =>
            through === 1 ? 0 : Math.min(-Math.log(through === 0 ? leastThrough : through) / absorption.distance, most),
          ),
    scattering:
      scattering === undefined || scattering === false
        ? none
        : each(strongest(channelsOf(scattering.tint ?? plainScattering.tint)), (share) =>
            Math.min(share / scattering.distance, most),
          ),
  }
}

/**
 * The palette row after an optics block that volume.wgsl reads a volume from, sixteen floats: how
 * much of each color a unit of the world's length dims, by taking it or scattering it; how much
 * more ahead than aside it scatters; and how much of each color it scatters a unit.
 */
export const volumeRow = (volume: Volume): ReadonlyArray<number> => {
  const { absorption, scattering } = coefficientsOf(volume)
  return [
    absorption[0] + scattering[0],
    absorption[1] + scattering[1],
    absorption[2] + scattering[2],
    volume.scattering ? (volume.scattering.forward ?? plainScattering.forward) : 0,
    ...scattering,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
  ]
}

// The array texture also carries scalar data. Decode only sheen RGB before any
// filtering, including the resize here and the GPU's mip and bilinear filters.
const linearBytes = Float64Array.from({ length: 256 }, (_, value) => 255 * toLinear(value / 255))

/**
 * A channel of `map` at the texel centres of a picture `width` by `height`, bilinearly and
 * repeated as the GPU samples it: the map itself where the sizes agree.
 */
const resample = (
  map: Texture,
  channel: number,
  width: number,
  height: number,
  into: Uint8Array,
  to: number,
  color: boolean,
) => {
  const value = (offset: number) => {
    const byte = map.rgba[offset + channel] ?? 0
    return color ? (linearBytes[byte] ?? 0) : byte
  }
  if (map.width === width && map.height === height) {
    for (let i = 0; i < width * height; i++) into[i * 4 + to] = Math.round(value(i * 4))
    return
  }
  const read = (x: number, y: number) =>
    value(4 * (((y + map.height) % map.height) * map.width + ((x + map.width) % map.width)))
  for (let y = 0; y < height; y++) {
    const v = ((y + 0.5) * map.height) / height - 0.5
    const top = Math.floor(v)
    const dy = v - top
    for (let x = 0; x < width; x++) {
      const u = ((x + 0.5) * map.width) / width - 0.5
      const left = Math.floor(u)
      const dx = u - left
      const a = read(left, top) * (1 - dx) + read(left + 1, top) * dx
      const b = read(left, top + 1) * (1 - dx) + read(left + 1, top + 1) * dx
      into[4 * (y * width + x) + to] = Math.round(a * (1 - dy) + b * dy)
    }
  }
}

/** A surface's pictures that make its layer maps, decoded: each channel's, or none. */
export interface Sources {
  readonly coat?: Texture | undefined
  readonly coatRoughness?: Texture | undefined
  readonly iridescence?: Texture | undefined
  readonly iridescenceThickness?: Texture | undefined
  readonly anisotropy?: Texture | undefined
  readonly sheenColor?: Texture | undefined
  readonly sheenRoughness?: Texture | undefined
  readonly transmission?: Texture | undefined
  readonly thickness?: Texture | undefined
}

/**
 * A surface's layer maps as `LayerMaps.layers` pictures `width` by `height`, one after another in
 * `rgba`, as large as the pictures they're made of (`packedGrid`): the coat's strength (red) and roughness
 * (green) and the film's strength (blue) and thickness (alpha); the anisotropy's direction and
 * strength; the sheen's color and roughness; how much it lets through and how thick it is. Each channel comes from its own picture's channel,
 * as the glTF extension reads it; one without a picture is white, which multiplies by one.
 */
export const layerMaps = (sources: Sources): Texture | undefined => {
  const given = Object.values(sources).filter((map): map is Texture => map !== undefined)
  const first = given[0]
  if (first === undefined) return undefined
  const { width, height } = given.slice(1).reduce(packedGrid, first)
  const size = width * height * 4
  const rgba = new Uint8Array(size * LayerMaps.layers).fill(255)
  const lay = (map: Texture | undefined, channel: number, layer: number, to: number = channel, color = false) => {
    if (map === undefined) return
    resample(map, channel, width, height, rgba.subarray(layer * size, (layer + 1) * size), to, color)
  }
  lay(sources.coat, 0, 0)
  lay(sources.coatRoughness, 1, 0)
  lay(sources.iridescence, 0, 0, 2)
  lay(sources.iridescenceThickness, 1, 0, 3)
  for (const channel of [0, 1, 2]) lay(sources.anisotropy, channel, 1)
  for (const channel of [0, 1, 2]) lay(sources.sheenColor, channel, 2, channel, true)
  lay(sources.sheenRoughness, 3, 2)
  lay(sources.transmission, 0, 3)
  lay(sources.thickness, 1, 3)
  return { width, height, rgba }
}
