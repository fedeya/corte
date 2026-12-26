import type { Shadow, Thing, World } from "../world.ts"

export const settings = (value: Shadow | undefined, kind: "point" | "spot" | "sun") => {
  if (value === false) return undefined
  const options = value === true ? {} : (value ?? {})
  return {
    resolution: options.resolution ?? (kind === "sun" ? undefined : kind === "spot" ? 2048 : 682),
    softness: options.softness ?? (kind === "sun" ? 0.05 : undefined),
    intensity: options.intensity ?? 1,
    bias: options.bias ?? 0,
    normalBias: options.normalBias,
  }
}

/** A panorama or imported light selection replaces only the implicit sun. */
export const hasSun = (world: World<string, string>) =>
  world.light !== false &&
  (world.light !== undefined || (world.sky?.kind !== "panorama" && !world.importedLights?.length))

// Shared across all placements, including batches with different opacities.
const solid = { cast: true, reason: "opacity >= 0.5" } as const
const faded = { cast: false, reason: "opacity < 0.5" } as const

export const facesCamera = ({ mesh }: Thing) =>
  typeof mesh !== "string" && (mesh.kind === "sprite" || mesh.kind === "points" || mesh.kind === "ribbon")

/** Resolve the two choices independently. The shader returns before lighting unlit surfaces.
 * Only casting can change between copies of the same surface. */
export const participation = (
  thing: Thing,
  { unlit, blends, transmission }: { readonly unlit: boolean; readonly blends: boolean; readonly transmission: number },
) => {
  const { shadow } = thing
  const cast = typeof shadow === "boolean" ? shadow : shadow?.cast
  const receive = typeof shadow === "object" ? shadow.receive : undefined
  const fixed = facesCamera(thing)
    ? { cast: false, reason: "camera-facing" }
    : cast !== undefined
      ? { cast, reason: "mesh" }
      : blends
        ? { cast: false, reason: "blend" }
        : transmission > 0
          ? { cast: false, reason: "transmission" }
          : undefined
  return {
    receive: !unlit && (receive ?? true),
    receiveReason: unlit ? "unlit" : receive === undefined ? "default" : "mesh",
    casting: (opacity: number) => fixed ?? (opacity >= 0.5 ? solid : faded),
  }
}
