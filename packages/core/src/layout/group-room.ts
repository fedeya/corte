import type * as Scene from "../scene.ts"
import { sides } from "./padding.ts"
import { bound, least, type Axis, type Room } from "./sizing.ts"

/** A group's inside is the basis of its children's percentages and the limit on their sizes. */
export const groupRoom = (node: Scene.Group, room: Room, width: number | undefined, height: number | undefined) => {
  const pad = sides(node.layout?.padding)
  const padX = pad.left + pad.right
  const padY = pad.top + pad.bottom
  const inside = (outer: number | undefined, padding: number) =>
    outer === undefined ? undefined : Math.max(0, outer - padding)
  const innerW = inside(width, padX)
  const innerH = inside(height, padY)
  const maxW = inside(width ?? least(room.width, node.maxWidth), padX)
  const maxH = inside(height ?? least(room.height, node.maxHeight), padY)

  const settle = (axis: Axis, content: number) => {
    const size = axis === "width" ? innerW : innerH
    const padding = axis === "width" ? padX : padY
    return size ?? bound(node, axis, content + padding) - padding
  }
  const roomOf = (
    width: number | undefined,
    tightWidth: boolean,
    height: number | undefined,
    tightHeight: boolean,
  ): Room => ({ width, height, tightWidth, tightHeight, basisWidth: innerW, basisHeight: innerH })

  return {
    pad,
    padX,
    padY,
    innerW,
    innerH,
    maxW,
    maxH,
    minWidth: node.minWidth,
    minHeight: node.minHeight,
    settle,
    roomOf,
  }
}

export type GroupRoom = ReturnType<typeof groupRoom>
