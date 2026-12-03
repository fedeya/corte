import * as Scene from "../scene.ts"

// How one shot gives way to the next, for `Sequence` and for a film's cuts: both draw the two
// shots at the same frame and blend them.

/** The kinds of transition: a `fade`, a `wipe`, a `slide`, an `iris`, a `slice` or a `zoom`. */
export type Kind = "fade" | "wipe" | "slide" | "iris" | "slice" | "zoom"

/** The incoming shot drawn over the outgoing one as `progress` goes from 0 to 1. */
export const blend = (kind: Kind, progress: number, outgoing: Scene.Frame, incoming: Scene.Frame): Scene.Frame => {
  const { width, height } = outgoing
  const root = (() => {
    switch (kind) {
      case "fade":
        return Scene.group([outgoing.root, { kind: "group", opacity: progress, children: [incoming.root] }])
      case "wipe":
        return Scene.group([
          outgoing.root,
          { kind: "group", clip: { x: 0, y: 0, width: width * progress, height }, children: [incoming.root] },
        ])
      case "slide":
        return Scene.group([
          { kind: "group", translate: { x: -width * progress, y: 0 }, children: [outgoing.root] },
          { kind: "group", translate: { x: width * (1 - progress), y: 0 }, children: [incoming.root] },
        ])
      case "iris": {
        // A circle from the middle, as wide as the frame's diagonal at the end.
        const radius = Math.max(0.01, (Math.hypot(width, height) / 2) * progress)
        const d =
          `M ${width / 2 - radius} ${height / 2} a ${radius} ${radius} 0 1 0 ${2 * radius} 0 ` +
          `a ${radius} ${radius} 0 1 0 ${-2 * radius} 0 Z`
        return Scene.group([outgoing.root, { kind: "group", clip: { d }, children: [incoming.root] }])
      }
      case "slice": {
        // One cut from the bottom-left corner to the top-right, and the halves part across it, far
        // enough at the end to leave the frame.
        const diagonal = Math.hypot(width, height)
        const away = progress * ((width * height) / diagonal) * 1.1
        const across = { x: (-height / diagonal) * away, y: (-width / diagonal) * away }
        const [left, bottom, right, top] = [-width * 0.1, height * 1.1, width * 1.1, -height * 0.1]
        const half = (d: string, sign: 1 | -1): Scene.Node => ({
          kind: "group",
          translate: { x: across.x * sign, y: across.y * sign },
          children: [{ kind: "group", clip: { d }, children: [outgoing.root] }],
        })
        return Scene.group([
          incoming.root,
          half(`M ${left} ${bottom} L ${right} ${top} L ${left} ${top} Z`, 1),
          half(`M ${left} ${bottom} L ${right} ${top} L ${right} ${bottom} Z`, -1),
        ])
      }
      case "zoom":
        return Scene.group([
          outgoing.root,
          {
            kind: "group",
            opacity: progress,
            transform: { scale: 1.12 - 0.12 * progress, origin: { x: width / 2, y: height / 2 } },
            children: [incoming.root],
          },
        ])
    }
  })()
  return Scene.frame({ width, height }, root)
}
