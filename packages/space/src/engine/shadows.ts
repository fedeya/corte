import type { Shadow, Participation } from "../world.ts"

export const settings = (value: Shadow | undefined, kind: "point" | "spot" | "sun") => {
  if (!value) return undefined
  const options = value === true ? {} : value
  return {
    resolution: options.resolution ?? (kind === "sun" ? undefined : kind === "spot" ? 2048 : 682),
    softness: options.softness ?? (kind === "sun" ? 0.05 : undefined),
    intensity: options.intensity ?? 1,
    bias: options.bias ?? 0,
    normalBias: options.normalBias,
  }
}

export const casting = (value: Participation | undefined) => (typeof value === "boolean" ? value : value?.cast)
export const receives = (value: Participation | undefined) => typeof value !== "object" || value.receive !== false
