import * as V from "@corte/runtime/Vector"
import type { RectAreaLight } from "../world.ts"

/** A rectangle light as the shaders read it: its middle, half its sides, and its face's light. */
export interface Panel {
  readonly shadow: boolean
  readonly center: V.Vec
  readonly right: V.Vec
  readonly top: V.Vec
}

/** Its middle and half sides: `right` × `top` points the way its face does, at its target. */
export const panelOf = (lamp: RectAreaLight): Panel => {
  const [x, y] = V.facing(V.subtract(lamp.target ?? [0, 0, 0], lamp.position), lamp.up ?? [0, 1, 0])
  const half = (v: V.Vec, k: number): V.Vec => [v[0] * k, v[1] * k, v[2] * k]
  return {
    shadow: lamp.shadow ?? true,
    center: lamp.position,
    right: half(x, lamp.width / 2),
    top: half(y, lamp.height / 2),
  }
}

/**
 * The share of the light from all round a point gets from the panel, as a matte surface facing
 * `normal` there sees it: Lambert's formula round the quad, each edge its angle times its plane's
 * normal along `normal`, over 2π. 1 where the face fills all a surface sees.
 */
export const formFactor = ({ center, right, top }: Panel, point: V.Vec, normal: V.Vec): number => {
  const corner = (a: number, b: number): V.Vec =>
    V.unit([
      center[0] + a * right[0] + b * top[0] - point[0],
      center[1] + a * right[1] + b * top[1] - point[1],
      center[2] + a * right[2] + b * top[2] - point[2],
    ])
  const corners = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
  let sum = 0
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % 4] ?? a
    const across = V.cross(a, b)
    const sine = Math.hypot(...across)
    if (sine > 1e-12) sum += (V.dot(across, normal) / sine) * Math.acos(Math.min(1, Math.max(-1, V.dot(a, b))))
  })
  return Math.abs(sum) / (2 * Math.PI)
}

/**
 * How bright its face is, for its `intensity` to be how bright it lights where it's aimed: a white
 * matte card at its target, facing its middle, looks `intensity` times as bright as its color.
 */
export const radianceOf = (lamp: RectAreaLight, panel: Panel = panelOf(lamp)): number => {
  const target = lamp.target ?? [0, 0, 0]
  const covered = formFactor(panel, target, V.unit(V.subtract(lamp.position, target)))
  return covered > 0 ? (lamp.intensity ?? 1) / covered : 0
}
