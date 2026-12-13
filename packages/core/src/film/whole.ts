import * as Scene from "../scene.ts"

/**
 * A group the size of a frame that hands each child the whole frame, tight, as the frame hands its
 * root: how the library puts a frame's root under a transition, an overlay or a caption, so it's
 * laid out there as it would be alone.
 */
export const whole = (
  { width, height }: Scene.Viewport,
  fields: Omit<Scene.Group, "_tag" | "layout" | "width" | "height">,
): Scene.Group => Scene.Group({ ...fields, width, height, layout: { direction: "overlap", fit: "expand" } })
