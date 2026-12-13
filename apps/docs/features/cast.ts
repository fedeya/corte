import { Assets } from "corte-video"

// The cast of the Features page's films: Clac and Mega, the home page's cartoon, in poses drawn for
// these films (assets/, from the cartoon's model sheet: assets/CREDITS.md) and one of the cartoon's
// own (examples/rollo/assets/keys), in the cartoon's palette, a 1928 print's black, white and
// greys. Each film imports what it shows.

const pose = (name: string) => Assets.image(`Pose-${name}`, new URL(`./assets/${name}.svg`, import.meta.url))

/** Clac stepping on stage: ta-da. */
export const ClacTaDa = pose("clac-tada")
/** Clac about to clap a take, pointing at it. */
export const ClacAction = pose("clac-action")
/** Clac playing a handheld game. */
export const ClacPlays = pose("clac-game")
/** Clac hopping for joy. */
export const ClacHops = pose("clac-hop")
/** Clac flinching from a shout, his hands over his ears. */
export const ClacFlinches = pose("clac-ears")
/** Mega, the megaphone, directing from his chair. */
export const MegaDirects = pose("mega-chair")
/** Mega shouting. */
export const MegaShouts = Assets.image(
  "Key-mega-shout",
  new URL("../../../examples/rollo/assets/keys/mega-shout.svg", import.meta.url),
)

/** Clac's face, and his clap stick's stripes, for the 3D Clac to wear. */
export const face = Assets.image(
  "Clac3dFace",
  new URL("../../../examples/rollo/assets/space/face.png", import.meta.url),
)
export const stick = Assets.image(
  "Clac3dStick",
  new URL("../../../examples/rollo/assets/space/stick.png", import.meta.url),
)

/** The cartoon's palette: the ink, a face's white, and the greys of the painted stage. */
export const ink = "#141311"
export const paper = "#F1EEE6"
export const light = "#C9C4B8"
export const mid = "#8D877C"
export const dark = "#3B3833"
