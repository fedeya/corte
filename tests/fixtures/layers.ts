import { Scene } from "corte-video"

export const viewport = { width: 120, height: 80 }
export const black = Scene.Rect({ at: { x: 0, y: 0 }, width: 120, height: 80, fill: "#000000" })

export const layer = (
  layer: Scene.Layer,
  children: ReadonlyArray<Scene.Node>,
  more: Partial<Scene.Group> = {},
): Scene.Node => ({ _tag: "Group", ...more, layer, children })

export const hexAt = (pixels: Uint8Array, x: number, y: number) => {
  const at = (y * viewport.width + x) * 4
  return `#${[...pixels.subarray(at, at + 3)].map((value) => value.toString(16).padStart(2, "0").toUpperCase()).join("")}`
}

/** How far apart two pictures are: the largest difference in any channel of any pixel. */
export const difference = (a: Uint8Array, b: Uint8Array) => {
  let largest = 0
  for (let index = 0; index < a.length; index++) {
    largest = Math.max(largest, Math.abs((a[index] ?? 0) - (b[index] ?? 0)))
  }
  return largest
}
