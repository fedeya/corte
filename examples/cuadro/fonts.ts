import { Assets } from "corte-video"

const file = (name: string) => new URL(`./assets/fonts/${name}`, import.meta.url)

// The film's faces, declared in its assets in this order: text that names none is set in the first.
export const Body = Assets.font("Body", file("Inter-SemiBold.otf"))
export const Bold = Assets.font("Bold", file("Inter-Bold.otf"))
export const Black = Assets.font("Black", file("InterDisplay-Black.otf"))
export const Mono = Assets.font("Mono", file("JetBrainsMono-Medium.ttf"))
export const Fell = Assets.font("Fell", file("IMFellEnglishSC-Regular.ttf"))
export const FellItalic = Assets.font("FellItalic", file("IMFellEnglish-Italic.ttf"))
export const Deco = Assets.font("Deco", file("Limelight-Regular.ttf"))
export const Michroma = Assets.font("Space", file("Michroma-Regular.ttf"))
export const Pixel = Assets.font("Pixel", file("PressStart2P-Regular.ttf"))
export const Term = Assets.font("Term", file("VT323-Regular.ttf"))

export const fonts = [Body, Bold, Black, Mono, Fell, FellItalic, Deco, Michroma, Pixel, Term]
