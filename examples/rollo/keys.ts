import { Assets, type Video } from "corte-video"

// The key poses: whole drawings of each character in one pose, generated from its model sheet
// (assets/ref) and traced with vtracer into assets/keys. Between keys a drawing is held, as a 1928
// cartoon held a drawing, and moved only as a whole: a hop, a lean, a squash.

export const keyNames = [
  "clac-idle",
  "clac-jump",
  "clac-clap",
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
  "clac-joy",
  "mega-idle",
  "mega-wind",
  "mega-shout",
  "typewriter",
  "curtain",
  "beret",
] as const
export type KeyName = (typeof keyNames)[number]

/**
 * Where the beret sits on each of Clac's drawings, in the drawing's own pixels: on top of the clap
 * stick, facing the way the stick points.
 */
const crowns: Partial<Record<KeyName, Assets.ImagePoint>> = {
  "clac-idle": { x: 1102, y: 42, angle: -86 },
  "clac-wave": { x: 1475, y: 356, angle: -104 },
  "clac-show": { x: 827, y: 338, angle: -102 },
  "clac-back": { x: 994, y: 304, angle: -102 },
  "clac-sing": { x: 821, y: 453, angle: -108 },
  "clac-sign": { x: 828, y: 195, angle: -90 },
  "clac-clap": { x: 1386, y: 87, angle: -82 },
  "clac-sweet2": { x: 1209, y: 63, angle: -84 },
  "clac-dark": { x: 1294, y: 124, angle: -84 },
  "clac-lunge": { x: 1619, y: 292, angle: -92 },
  "clac-scheme": { x: 1091, y: 144, angle: -108 },
  "clac-joy": { x: 1426, y: 393, angle: -120 },
}

const fileOf = (name: KeyName) => new URL(`./assets/keys/${name}.svg`, import.meta.url)
/** The drawings with a crown, which the beret can be put on. */
const crowned = new Map<KeyName, Assets.ImageFile<"crown">>()
const keyImages = new Map(
  keyNames.map((name) => {
    const crown = crowns[name]
    if (crown === undefined) return [name, Assets.image(`Key-${name}`, fileOf(name))]
    const image = Assets.image(`Key-${name}`, fileOf(name), { points: { crown } })
    crowned.set(name, image)
    return [name, image]
  }),
)
/** A drawing of Clac that has a crown to put the beret on, if this one does. */
export const crownedKey = (name: KeyName): Assets.ImageFile<"crown"> | undefined => crowned.get(name)

/** The director's beret, by the middle of its band, where it sits on a crown, facing up. */
export const beret = Assets.image("Key-beret", fileOf("beret"), { points: { band: { x: 1350, y: 1690, angle: -90 } } })

const keyImage = (name: KeyName): Assets.ImageFile => {
  const image = keyImages.get(name)
  if (image === undefined) {
    throw new Error(`No drawing for ${name}`)
  }
  return image
}

/** Each traced drawing's size, in pixels of the trace: its proportions. */
const sizes: Record<KeyName, readonly [number, number]> = {
  "clac-idle": [2091, 2805],
  "clac-jump": [2113, 3021],
  "clac-clap": [2771, 2172],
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
  "clac-joy": [2627, 2807],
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
  return h.image
    .source(keyImage(name))
    .geometry({ at: { x, y: ground }, anchor: { x: "center", y: "end" }, width, height })
    .style({ fit: "contain", transform: { scaleX: flip ? -1 : 1 } })
}
