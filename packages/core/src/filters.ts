import * as Native from "./internal/filters.ts"

// Native operations shared with the renderer. The authoring catalog lives in Effects.
export const Dither = Native.Dither.filter
export const Grain = Native.Grain.filter
export const Posterize = Native.Posterize.filter
export const GradientMap = Native.GradientMap.filter
export const Displace = Native.Displace.filter
export const Holes = Native.Holes.filter
