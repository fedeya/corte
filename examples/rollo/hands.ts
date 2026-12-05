import { Assets, type Video } from "corte"

// The gloves, traced: each drawing of the hand model sheets (assets/ref/gloves.png and
// gloves-hips.png), cut out and traced with vtracer into assets/gloves. A pose names one; a hand draws it at its wrist.

export const gloveNames = [
  "open",
  "back",
  "fist",
  "point",
  "thumb",
  "wave",
  "grab",
  "hold",
  "flat",
  "peace",
  "hip",
  "hang",
  "hipFist",
  "hipPalm",
] as const
export type GloveName = (typeof gloveNames)[number]

/** Each glove's drawing, as a declared image. */
const gloveImages = new Map(
  gloveNames.map((name) => [
    name,
    Assets.image(`Glove-${name}`, new URL(`./assets/gloves/${name}.svg`, import.meta.url)),
  ]),
)
const gloveImage = (name: GloveName): Assets.ImageFile => {
  const image = gloveImages.get(name)
  if (image === undefined) {
    throw new Error(`No drawing for the ${name} glove`)
  }
  return image
}

/** Every glove, for `assets.images`. */
export const gloveAssets = [...gloveImages.values()]

/**
 * A traced glove of `size` units across its longer side, centred at (`x`, `y`), turned by `turn`
 * degrees and mirrored for the other hand when `flip`.
 */
export const TracedGlove = (h: Video.H, name: GloveName, x: number, y: number, size: number, turn = 0, flip = false) =>
  h.group
    .translateBy({ x, y })
    .transform({ rotation: turn, scaleX: flip ? -1 : 1 })
    .children(
      h.image
        .source(gloveImage(name))
        .geometry({ x: -size / 2, y: -size / 2, width: size, height: size })
        .style({ fit: "contain" }),
    )

/** The side of the screen a hand is on, for a character facing us: its right hand is on our left. */
export type Side = "left" | "right"

/**
 * Where each glove's wrist is, from the centre of its square, in shares of its side; which way its
 * fingers go from there, in degrees (0 up, 90 right, 180 down); and which side of the screen the
 * hand it draws belongs on. Each drawing is one hand: the open palm with its thumb on our left is a
 * left hand, on our right; the back of a hand with its thumb on our left is a right hand, on our
 * left. Drawn on the other side, a glove is mirrored, so a palm stays a palm and a back a back.
 */
const wrists: Record<GloveName, readonly [number, number, number, Side]> = {
  open: [0.03, 0.4, 0, "right"],
  back: [-0.02, 0.38, 0, "left"],
  fist: [-0.05, 0.37, 0, "left"],
  point: [-0.43, 0, 90, "right"],
  thumb: [-0.33, 0.23, 90, "right"],
  wave: [-0.1, 0.33, 0, "right"],
  grab: [-0.1, 0.23, 0, "left"],
  hold: [-0.33, 0.17, 90, "right"],
  flat: [-0.4, 0.1, 90, "right"],
  peace: [0.03, 0.4, 0, "left"],
  hip: [0.02, -0.4, 180, "left"],
  hang: [-0.03, -0.4, 180, "left"],
  // A right hand on its hip, its knuckles to us, the cuff up and out, the fingers down and in.
  hipFist: [-0.3, -0.3, 135, "left"],
  hipPalm: [-0.3, -0.32, 140, "left"],
}

/**
 * A traced glove on the end of an arm on `side` of the screen: its wrist at `wrist`, its fingers on
 * along the arm's direction there (`along`, in degrees, 0 up), `size` units across.
 */
export const Hand = (
  h: Video.H,
  name: GloveName,
  side: Side,
  wrist: readonly [number, number],
  along: number,
  size: number,
) => {
  const [ox, oy, fingers, drawn] = wrists[name]
  const flip = side !== drawn
  return h.group
    .translateBy({ x: wrist[0], y: wrist[1] })
    .transform({ rotation: flip ? along + fingers : along - fingers })
    .children(
      h.group.transform({ scaleX: flip ? -1 : 1 }).children(
        h.image
          .source(gloveImage(name))
          .geometry({ x: -size / 2 - ox * size, y: -size / 2 - oy * size, width: size, height: size })
          .style({ fit: "contain" }),
      ),
    )
}
