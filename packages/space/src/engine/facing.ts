import type { Shape, Vec3 } from "@corte/core/Space"
import * as M from "./math.ts"
import * as Groups from "./groups.ts"

// Paths of the same length share two vertices per point, including across
// shutter samples. Their changing positions and paint belong to the frame.
export const shapeKey = (shape: Shape) => {
  if (shape.kind === "isosurface") return shape.kind
  if (shape.kind === "ribbon") return "ribbon:" + shape.points.length
  if (shape.kind === "sprite") return "sprite:" + (shape.shape ?? "rectangle")
  // Every cloud of a shape shares one template. Its points come with the frame.
  if (shape.kind === "points") return "points:" + shape.shape
  return JSON.stringify(shape)
}

// These templates have no joints. A negative fourth joint selects a view-dependent
// vertex in scene.wgsl without consuming another slot in the vertex layout.
export const marker = (shape: Shape | undefined) => {
  switch (shape?.kind) {
    case "sprite":
      return shape.shape === "circle" ? -2 : -1
    case "ribbon":
      return -3
    case "points":
      return shape.shape === "circle" ? -5 : -4
    default:
      return 0
  }
}

type Sprite = Extract<Shape, { kind: "sprite" }>
type Ribbon = Extract<Shape, { kind: "ribbon" }>

// The parent places the center and scales its axes. Leave the camera basis
// to the GPU so every pass, including a reflection, sees its own facing.
export const spriteMatrix = (sprite: Sprite, matrix: M.Affine, roll: number): M.Affine => {
  const m = (i: number) => matrix[i] ?? 0
  const [sx, sy, z] = M.axisScales(matrix)
  const x = sx * (sprite.diameter ?? sprite.width ?? 1)
  const y = sy * (sprite.diameter ?? sprite.height ?? 1)
  const radians = (roll * Math.PI) / 180
  const c = Math.cos(radians),
    s = Math.sin(radians)
  return [c * x, -s * y, 0, m(3), s * x, c * y, 0, m(7), 0, 0, z, m(11)]
}

export const ribbonSample = ({ points, width }: Ribbon, palette: Array<number>) => {
  const base = palette.length / 16
  let faded = false
  let widest = 0
  let distance = 0
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  // A pause may repeat one position for many samples. Give the whole run
  // the same join, keeping its paint and time samples on the strip.
  let end = 0
  let previous = points[0].position
  for (const [i, point] of points.entries()) {
    const { position, tint } = point
    if (i === end) {
      previous = points[i - 1]?.position ?? position
      distance += Math.hypot(position[0] - previous[0], position[1] - previous[1], position[2] - previous[2])
      end++
      while (end < points.length) {
        const candidate = points[end]?.position
        if (
          !candidate ||
          candidate[0] !== position[0] ||
          candidate[1] !== position[1] ||
          candidate[2] !== position[2]
        ) {
          break
        }
        end++
      }
    }
    const next = points[end]?.position ?? position
    const size = point.width ?? width
    const alpha = Groups.coverage(point)
    const color = tint ? M.linear(tint) : Groups.unchanged.tint
    faded ||= alpha < 1
    widest = Math.max(widest, size)
    for (const [axis, value] of position.entries()) {
      low[axis] = Math.min(low[axis] ?? Infinity, value)
      high[axis] = Math.max(high[axis] ?? -Infinity, value)
    }
    palette.push(...position, size * 0.5, ...previous, distance, ...next, 0, ...color, alpha)
  }
  if (distance > 0) {
    for (let i = 0; i < points.length; i++) {
      const offset = (base + i) * 16 + 7
      palette[offset] = (palette[offset] ?? 0) / distance
    }
  }
  // The shader caps the lateral offset at one full width. Enclose the bend
  // for any camera, including when fitting a secondary orthographic view.
  const corners = Array.from({ length: 8 }, (_, i): Vec3 => [
    ((i & 1 ? high[0] : low[0]) ?? 0) + (i & 1 ? widest : -widest),
    ((i & 2 ? high[1] : low[1]) ?? 0) + (i & 2 ? widest : -widest),
    ((i & 4 ? high[2] : low[2]) ?? 0) + (i & 4 ? widest : -widest),
  ])
  return { base, faded, corners }
}
