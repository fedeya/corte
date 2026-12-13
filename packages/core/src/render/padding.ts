import type * as Scene from "../scene.ts"

/** Layout and camera viewports reserve space by the same rules. */
export const sides = (padding: Scene.Padding | undefined) => {
  if (padding === undefined) return { top: 0, right: 0, bottom: 0, left: 0 }
  if (typeof padding === "number") return { top: padding, right: padding, bottom: padding, left: padding }
  const { x = 0, y = 0 } = padding
  return { top: padding.top ?? y, right: padding.right ?? x, bottom: padding.bottom ?? y, left: padding.left ?? x }
}
