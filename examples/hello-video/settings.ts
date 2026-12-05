import { Assets } from "corte"

export const title = "Built with Effect"

export const inter = new URL("./assets/Inter-SemiBold.otf", import.meta.url)

/** The examples' assets: one font, so it is the default. */
export const assets = { fonts: [Assets.font("Inter", inter)] }
