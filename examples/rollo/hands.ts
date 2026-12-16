import { Assets, Video } from "corte-video"

// The gloves, traced: each drawing of the hand model sheet (assets/ref/gloves.png), cut out and traced with vtracer into assets/gloves. A pose names one; a hand draws it at its wrist.

export const gloveNames = ["open", "back", "fist", "wave", "down"] as const
export type GloveName = (typeof gloveNames)[number]

/** The side of the screen a hand is on, for a character facing us: its right hand is on our left. */
export type Side = "left" | "right"

/**
 * Where each glove's wrist is, in its drawing's pixels, facing the way its fingers go from there;
 * and which side of the screen the hand it draws belongs on. Each drawing is one hand: the open
 * palm with its thumb on our left is a left hand, on our right; the back of a hand with its thumb on
 * our left is a right hand, on our left. Drawn on the other side, a glove is mirrored, so a palm
 * stays a palm and a back a back.
 */
const wrists: Record<GloveName, readonly [Assets.ImagePoint, Side]> = {
  open: [{ x: 416, y: 742, angle: -90 }, "right"],
  back: [{ x: 357, y: 733, angle: -90 }, "left"],
  fist: [{ x: 307, y: 611, angle: -90 }, "left"],
  wave: [{ x: 348, y: 686, angle: -90 }, "right"],
  // The back of a hand reaching down from above, its fingers hanging: the cuff on top.
  down: [{ x: 431, y: 62, angle: 90 }, "right"],
}

/** Each glove's drawing, as a declared image with its wrist. */
const gloveImages = new Map(
  gloveNames.map((name) => [
    name,
    Assets.image(`Glove-${name}`, new URL(`./assets/gloves/${name}.svg`, import.meta.url), {
      points: { wrist: wrists[name][0] },
    }),
  ]),
)
const gloveImage = (name: GloveName): Assets.ImageFile<"wrist"> => {
  const image = gloveImages.get(name)
  if (image === undefined) {
    throw new Error(`No drawing for the ${name} glove`)
  }
  return image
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
  const glove = Video.ref(h.id("glove", name), gloveImage(name))
  const flip = side !== wrists[name][1]
  // The arm's direction is this group's right; mirrored across it on the other side.
  return h.group
    .geometry({ at: { x: wrist[0], y: wrist[1] } })
    .style({ transform: { origin: { x: 0, y: 0 }, rotation: along - 90, scaleY: flip ? -1 : 1 } })
    .children(
      // Its wrist on the arm's end, its fingers turned to face along the arm.
      h.image
        .source(gloveImage(name))
        .id(glove.id)
        .geometry({
          at: { x: 0, y: 0 },
          anchor: glove.point("wrist"),
          inherit: { rotation: 1 },
          width: size,
          height: size,
        })
        .style({ fit: "contain" }),
    )
}
