import { Assets } from "corte-video"

// The photographs and the clip the film draws, made once, as values: the parts draw them and
// Cuadro.ts declares them.

const file = (name: string) => new URL(`./assets/${name}`, import.meta.url)

export const HorseCard = Assets.image("HorseCard", file("horse-in-motion.jpg"))
export const Street = Assets.image("Street", file("paris-omnibus.jpg"))
export const Hearse = Assets.image("Hearse", file("paris-hearse.jpg"))
export const MoonPhoto = Assets.image("MoonPhoto", file("moon.jpg"))
export const Valley = Assets.image("Valley", file("valley.jpg"))
export const GallopClip = Assets.video("GallopClip", file("gallop.mp4"))

export const images = [HorseCard, Street, Hearse, MoonPhoto, Valley]
export const videos = [GallopClip]
