import * as Scene from "../scene.ts"
import type { BuiltInTransition } from "./timeline.ts"
import { whole } from "./whole.ts"

// How one shot gives way to the next at a film's cut: both are drawn at the same frame and blended.

/** Resolves a `Scene.Coordinate` (pixels or percentage) against a frame axis length. */
const resolveCoord = (value: Scene.Coordinate, span: number): number =>
  typeof value === "number" ? value : (Number(value.slice(0, -1)) / 100) * span

/** The incoming shot drawn over the outgoing one as `progress` goes from 0 to 1. */
export const blend = (
  transition: BuiltInTransition,
  progress: number,
  outgoing: Scene.Frame,
  incoming: Scene.Frame,
): Scene.Frame => {
  const { width, height } = outgoing
  const frame = { width, height }
  const children = ((): ReadonlyArray<Scene.Node> => {
    switch (transition.kind) {
      case "fade":
        return [outgoing.root, whole(frame, { opacity: Math.min(1, Math.max(0, progress)), children: [incoming.root] })]
      case "wipe": {
        const clamped = Math.min(1, Math.max(0, progress))
        const from = transition.from ?? "left"
        const clip =
          from === "left"
            ? { x: 0, y: 0, width: width * clamped, height }
            : from === "right"
              ? { x: width * (1 - clamped), y: 0, width: width * clamped, height }
              : from === "top"
                ? { x: 0, y: 0, width, height: height * clamped }
                : { x: 0, y: height * (1 - clamped), width, height: height * clamped }
        return [outgoing.root, whole(frame, { clip, children: [incoming.root] })]
      }
      case "slide": {
        const from = transition.from ?? "right"
        const outOffset =
          from === "right"
            ? { x: -width * progress, y: 0 }
            : from === "left"
              ? { x: width * progress, y: 0 }
              : from === "bottom"
                ? { x: 0, y: -height * progress }
                : { x: 0, y: height * progress }
        const inOffset =
          from === "right"
            ? { x: width * (1 - progress), y: 0 }
            : from === "left"
              ? { x: -width * (1 - progress), y: 0 }
              : from === "bottom"
                ? { x: 0, y: height * (1 - progress) }
                : { x: 0, y: -height * (1 - progress) }
        return [
          whole(frame, { translate: outOffset, children: [outgoing.root] }),
          whole(frame, { translate: inOffset, children: [incoming.root] }),
        ]
      }
      case "iris": {
        const cx = transition.at === undefined ? width / 2 : resolveCoord(transition.at.x, width)
        const cy = transition.at === undefined ? height / 2 : resolveCoord(transition.at.y, height)
        // Reach the farthest corner of the frame so the iris always covers the whole frame at 1.
        const reach = Math.max(
          Math.hypot(cx, cy),
          Math.hypot(width - cx, cy),
          Math.hypot(cx, height - cy),
          Math.hypot(width - cx, height - cy),
        )
        const radius = Math.max(0.01, reach * progress)
        const d =
          `M ${cx - radius} ${cy} a ${radius} ${radius} 0 1 0 ${2 * radius} 0 ` +
          `a ${radius} ${radius} 0 1 0 ${-2 * radius} 0 Z`
        return [outgoing.root, whole(frame, { clip: { d }, children: [incoming.root] })]
      }
      case "slice": {
        if (transition.angle === undefined) {
          // One cut from the bottom-left corner to the top-right, and the halves part across it, far
          // enough at the end to leave the frame.
          const diagonal = Math.hypot(width, height)
          const away = Math.max(0, progress) * ((width * height) / diagonal) * 1.1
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
        // A cut line through the centre of the frame at `angle` degrees, parting perpendicular to it.
        const rad = (transition.angle * Math.PI) / 180
        const ux = Math.cos(rad)
        const uy = Math.sin(rad)
        const nx = -uy
        const ny = ux
        const cx = width / 2
        const cy = height / 2
        const span = Math.hypot(width, height) * 2
        const reach = (Math.abs(nx) * (width / 2) + Math.abs(ny) * (height / 2)) * 1.1
        const away = Math.max(0, progress) * reach
        const p1x = cx - ux * span
        const p1y = cy - uy * span
        const p2x = cx + ux * span
        const p2y = cy + uy * span
        const half = (sign: 1 | -1) => {
          const d = `M ${p1x} ${p1y} L ${p2x} ${p2y} L ${p2x + nx * span * sign} ${p2y + ny * span * sign} L ${p1x + nx * span * sign} ${p1y + ny * span * sign} Z`
          return whole(frame, {
            translate: { x: nx * away * sign, y: ny * away * sign },
            children: [whole(frame, { clip: { d }, children: [outgoing.root] })],
          })
        }
        return [incoming.root, half(1), half(-1)]
      }
      case "zoom": {
        const start = transition.scale ?? 1.12
        const scale = Math.max(0.01, start + (1 - start) * progress)
        return [
          outgoing.root,
          whole(frame, {
            opacity: Math.min(1, Math.max(0, progress)),
            transform: { scale, origin: "center" },
            children: [incoming.root],
          }),
        ]
      }
    }
  })()
  return Scene.Frame({ width, height, root: whole(frame, { children }) })
}
