import { Assets } from "corte-video"

const file = (name: string) => new URL(`./assets/fonts/${name}`, import.meta.url)

// The film's faces, declared in its assets in this order: text that names none is set in the first.
export const Inter = Assets.font("Inter", file("Inter-SemiBold.otf"))
export const Bungee = Assets.font("Bungee", file("Bungee-Regular.ttf"))
export const Monoton = Assets.font("Monoton", file("Monoton-Regular.ttf"))
export const Shrikhand = Assets.font("Shrikhand", file("Shrikhand-Regular.ttf"))
export const Mono = Assets.font("Mono", file("SpaceMono-Regular.ttf"))
export const CrimsonItalic = Assets.font("CrimsonItalic", file("CrimsonText-Italic.ttf"))
export const CrimsonBold = Assets.font("CrimsonBold", file("CrimsonText-SemiBold.ttf"))

export const fonts = [Inter, Bungee, Monoton, Shrikhand, Mono, CrimsonItalic, CrimsonBold]
