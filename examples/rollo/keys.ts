import { Assets, type Video } from "corte"

// The key poses: whole drawings of each character in one pose, generated from its model sheet
// (assets/ref) and traced with vtracer into assets/keys. Between keys a drawing is held, as a 1928
// cartoon held a drawing, and moved only as a whole: a hop, a lean, a squash.

export const keyNames = [
  "clac-idle",
  "clac-jump",
  "clac-clap",
  "clac-laugh",
  "clac-sweet",
  "clac-dark",
  "clac-sweet2",
  "clac-bend",
  "clac-wave",
  "clac-show",
  "clac-back",
  "clac-sing",
  "clac-sign",
  "clac-lunge",
  "clac-scheme",
  "mega-idle",
  "mega-wind",
  "mega-shout",
  "typewriter",
  "curtain",
  "beret",
] as const
export type KeyName = (typeof keyNames)[number]

const keyImages = new Map(
  keyNames.map((name) => [name, Assets.image(`Key-${name}`, new URL(`./assets/keys/${name}.svg`, import.meta.url))]),
)
const keyImage = (name: KeyName): Assets.ImageFile => {
  const image = keyImages.get(name)
  if (image === undefined) {
    throw new Error(`No drawing for ${name}`)
  }
  return image
}

/** Every key, for `assets.images`. */
export const keyAssets = [...keyImages.values()]

/** Each traced drawing's size, in pixels of the trace: its proportions. */
const sizes: Record<KeyName, readonly [number, number]> = {
  "clac-idle": [2091, 2805],
  "clac-jump": [2113, 3021],
  "clac-clap": [2771, 2172],
  "clac-laugh": [2800, 2863],
  "clac-sweet": [2227, 2964],
  "clac-dark": [2368, 2753],
  "clac-sweet2": [2368, 2523],
  "clac-bend": [2299, 2920],
  "clac-wave": [2654, 2967],
  "clac-show": [2594, 2937],
  "clac-back": [1805, 3043],
  "clac-sing": [2247, 3022],
  "clac-sign": [1657, 2994],
  "clac-lunge": [3053, 3072],
  "clac-scheme": [1702, 2997],
  typewriter: [2928, 2949],
  curtain: [1437, 3014],
  beret: [2700, 1852],
  "mega-idle": [1396, 2975],
  "mega-wind": [2101, 2976],
  "mega-shout": [2429, 2901],
}

/**
 * A key drawing standing on (`x`, `ground`), `height` units tall, centred across `x`; mirrored when
 * `flip`, to face the other way.
 */
export const Key = (h: Video.H, name: KeyName, x: number, ground: number, height: number, flip = false) => {
  const [w, hh] = sizes[name]
  const width = (height * w) / hh
  return h.group
    .translateBy({ x, y: ground })
    .transform({ scaleX: flip ? -1 : 1 })
    .children(
      h.image
        .source(keyImage(name))
        .geometry({ x: -width / 2, y: -height, width, height })
        .style({ fit: "contain" }),
    )
}
