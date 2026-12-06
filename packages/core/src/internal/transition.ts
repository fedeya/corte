import * as Scene from "../scene.ts"
import { whole } from "./whole.ts"

// How one shot gives way to the next at a film's cut: both are drawn at the same frame and blended.

/** The kinds of transition: a `fade`, a `wipe`, a `slide`, an `iris`, a `slice` or a `zoom`. */
export type Kind = "fade" | "wipe" | "slide" | "iris" | "slice" | "zoom"

/** The incoming shot drawn over the outgoing one as `progress` goes from 0 to 1. */
export const blend = (kind: Kind, progress: number, outgoing: Scene.Frame, incoming: Scene.Frame): Scene.Frame => {
  const { width, height } = outgoing
  const frame = { width, height }
  const children = ((): ReadonlyArray<Scene.Node> => {
    switch (kind) {
      case "fade":
        return [outgoing.root, whole(frame, { opacity: progress, children: [incoming.root] })]
      case "wipe":
        return [
          outgoing.root,
          whole(frame, { clip: { x: 0, y: 0, width: width * progress, height }, children: [incoming.root] }),
        ]
      case "slide":
        return [
          whole(frame, { translate: { x: -width * progress, y: 0 }, children: [outgoing.root] }),
          whole(frame, { translate: { x: width * (1 - progress), y: 0 }, children: [incoming.root] }),
        ]
      case "iris": {
        // A circle from the middle, as wide as the frame's diagonal at the end.
        const radius = Math.max(0.01, (Math.hypot(width, height) / 2) * progress)
        const d =
          `M ${width / 2 - radius} ${height / 2} a ${radius} ${radius} 0 1 0 ${2 * radius} 0 ` +
          `a ${radius} ${radius} 0 1 0 ${-2 * radius} 0 Z`
        return [outgoing.root, whole(frame, { clip: { d }, children: [incoming.root] })]
      }
      case "slice": {
        // One cut from the bottom-left corner to the top-right, and the halves part across it, far
        // enough at the end to leave the frame.
        const diagonal = Math.hypot(width, height)
        const away = progress * ((width * height) / diagonal) * 1.1
        const across = { x: (-height / diagonal) * away, y: (-width / diagonal) * away }
        const [left, bottom, right, top] = [-width * 0.1, height * 1.1, width * 1.1, -height * 0.1]
        const half = (d: string, sign: 1 | -1) =>
          whole(frame, {
            translate: { x: across.x * sign, y: across.y * sign },
            children: [whole(frame, { clip: { d }, children: [outgoing.root] })],
          })
        return [
          incoming.root,
          half(`M ${left} ${bottom} L ${right} ${top} L ${left} ${top} Z`, 1),
          half(`M ${left} ${bottom} L ${right} ${top} L ${right} ${bottom} Z`, -1),
        ]
      }
      case "zoom":
        return [
          outgoing.root,
          whole(frame, {
            opacity: progress,
            transform: { scale: 1.12 - 0.12 * progress, origin: "center" },
            children: [incoming.root],
          }),
        ]
    }
  })()
  return Scene.Frame({ width, height, root: whole(frame, { children }) })
}
