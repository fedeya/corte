import type * as Scene from "../scene.ts"

/** Source pixels to the local axes of a picture's box, before clipping or transforms. */
export const pictureFit = (source: Scene.Viewport, box: Scene.Viewport, fit: Scene.Fit = "contain") => {
  const across = box.width / source.width
  const down = box.height / source.height
  const scale = fit === "cover" ? Math.max(across, down) : Math.min(across, down)
  const scaleX = fit === "fill" ? across : scale
  const scaleY = fit === "fill" ? down : scale
  return { scaleX, scaleY, x: (box.width - source.width * scaleX) / 2, y: (box.height - source.height * scaleY) / 2 }
}
