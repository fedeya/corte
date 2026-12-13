import { Effect } from "effect"
import { Space } from "corte-video"
import { source } from "../../packages/space/src/engine/source.ts"
import { PrepareId } from "../../packages/core/src/pixels/sources.ts"

// A corner for light bounced off a lit colored panel onto a matte white housing in its shadow
// (issue #570), and a reference that integrates the panel's light over a patch of the housing.
//
// The panel leans toward the housing under a spot that lights only the panel: the housing gets no
// light from the lamp, and without a sun or a sky, what shows on it is the panel's bounce alone. The
// reference follows the renderer's lamp and the panel's color, and integrates over the panel by
// quadrature what reaches a patch, the light a white surface there would show.

export type Vec3 = readonly [number, number, number]

// The housing as a box, or as a model whose one surface is named "Shell".
const World = source("Bounce", {
  meshes: { box: Space.box(), shell: Space.combine([{ name: "Shell", mesh: Space.box() }]) },
  textures: {},
})

/** Linear light of an sRGB hex color. */
export const linear = (hex: string): Vec3 => {
  const n = Number.parseInt(hex.slice(1), 16)
  const channel = (c: number) => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return [channel((n >> 16) & 255), channel((n >> 8) & 255), channel(n & 255)]
}
export const decode = (v: number) => {
  const c = v / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export const white = "#E0E0E0"
export const colors = { red: "#D02010", blue: "#1030D0", gray: "#808080" } as const
export type Panel = keyof typeof colors

// The housing, a unit box at the middle; the panel, 1.2 square, its face toward the housing and
// the lamp above; the lamp, a spot over the panel whose cone misses the housing.
const lean = Math.SQRT1_2
const panelNormal: Vec3 = [-lean, lean, 0]
export const panelAcross: Vec3 = [lean, lean, 0]
export const panelSide = 1.2
export const panelCenter = (away: number): Vec3 => [1.4 + away, -0.3, 0]
const lamp = { position: [1.4, 3.2, 0] as Vec3, angle: 24, softness: 0.2, intensity: 3, range: 8 }
export const lampAt = (away: number) => ({ ...lamp, position: [lamp.position[0] + away, lamp.position[1], 0] as Vec3 })
const blocker = { center: [0.75, 0, 0] as Vec3, size: [0.02, 1.6, 1.6] as Vec3 }
// A card over the panel's far half, in the lamp's light: its shadow darkens that half.
const shade = { center: [1.75, 1.6, 0] as Vec3, size: [0.7, 0.02, 1.6] as Vec3 }
type Box = typeof blocker

export interface Case {
  readonly name: string
  readonly panel: Panel
  readonly away?: number
  readonly lit?: boolean
  readonly blocked?: boolean
  readonly framing?: "wide" | "close"
  readonly ambient?: number
  readonly occlusion?: number
  readonly shade?: boolean
  readonly reflects?: boolean
  readonly bounce?: boolean
  /** The housing moved up or down, along its face, and the lamp and panel moved with it the other way. */
  readonly slide?: number
}

export const cameras: Record<"wide" | "close", Space.Camera> = {
  wide: { position: [1.2, 1.5, 3.5], target: [0.5, -0.1, 0], projection: { kind: "perspective", fov: 42 } },
  // The panel out of the picture, to its right: the same patches seen from nearer, across the face.
  close: { position: [0.95, 0.1, 2.0], target: [0.45, 0.0, 0.0], projection: { kind: "perspective", fov: 12 } },
}

export const world = (shot: Case): Space.World => {
  const away = shot.away ?? 0
  const spot = lampAt(away)
  const target: Vec3 = [spot.position[0], -0.3, 0]
  const receiver: Space.Group = {
    ...(shot.bounce ? { ambient: "surroundings" } : {}),
    ...(shot.reflects ? { reflections: "surroundings" } : {}),
    position: [0, shot.slide ?? 0, 0],
    things: [{ mesh: "box", color: white }],
  }
  return {
    camera: cameras[shot.framing ?? "wide"],
    background: "#000000",
    light: shot.ambient === undefined ? false : { direction: [0, 1, 0], color: "#000000", ambient: shot.ambient },
    ...(shot.occlusion ? { occlusion: { radius: shot.occlusion } } : {}),
    lights:
      shot.lit === false
        ? []
        : [
            {
              kind: "spot",
              position: spot.position,
              target,
              color: "#FFFFFF",
              intensity: spot.intensity,
              range: spot.range,
              angle: spot.angle,
              softness: spot.softness,
              shadow: true,
            },
          ],
    things: [
      receiver,
      {
        mesh: "box",
        position: panelCenter(away),
        rotation: [0, 0, 45],
        scale: [panelSide, 0.02, panelSide],
        color: colors[shot.panel],
      },
      ...(shot.blocked
        ? [{ mesh: "box", position: blocker.center, scale: blocker.size, color: "#606060" } satisfies Space.Thing]
        : []),
      ...(shot.shade
        ? [{ mesh: "box", position: shade.center, scale: shade.size, color: "#606060" } satisfies Space.Thing]
        : []),
    ],
  }
}

// ─── the reference ──────────────────────────────────────────────────────────────────────────────

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const len = (a: Vec3) => Math.sqrt(dot(a, a))
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** The light the lamp brings a point of the panel, as scene.wgsl's `lamp_light` has it. */
const lampLight = (away: number, point: Vec3) => {
  const spot = lampAt(away)
  const apart = sub(spot.position, point)
  const distance = len(apart)
  const l: Vec3 = [apart[0] / distance, apart[1] / distance, apart[2] / distance]
  const reach = Math.min(1, Math.max(0, 1 - distance / spot.range))
  const axis: Vec3 = [0, -1, 0]
  const half = (spot.angle * Math.PI) / 360
  const cone = smoothstep(Math.cos(half), Math.cos(half * (1 - spot.softness)), -dot(l, axis))
  return spot.intensity * reach * reach * cone * Math.max(0, dot(panelNormal, l))
}

/** Whether the segment from `a` to `b` crosses `box`. */
const crosses = (box: Box, a: Vec3, b: Vec3) => {
  let [t0, t1] = [0, 1]
  for (const axis of [0, 1, 2] as const) {
    const d = b[axis] - a[axis]
    const low = box.center[axis] - box.size[axis] / 2
    const high = box.center[axis] + box.size[axis] / 2
    if (Math.abs(d) < 1e-12) {
      if (a[axis] < low || a[axis] > high) return false
      continue
    }
    let [near, far] = [(low - a[axis]) / d, (high - a[axis]) / d]
    if (near > far) [near, far] = [far, near]
    t0 = Math.max(t0, near)
    t1 = Math.min(t1, far)
    if (t0 > t1) return false
  }
  return true
}

/**
 * The light, in the renderer's units (what a white surface shows), that the panel sends a point
 * `at` facing `normal`, and the share of its view the panel covers, cosine-weighted: by quadrature
 * over the panel, each piece's radiance its color times the lamp's and the ambient light it gets.
 */
export const reference = (shot: Case, at: Vec3, normal: Vec3) => {
  const away = shot.away ?? 0
  const albedo = linear(colors[shot.panel])
  const center = panelCenter(away)
  const depth: Vec3 = [0, 0, 1]
  const steps = 96
  const piece = (panelSide / steps) ** 2
  let light: [number, number, number] = [0, 0, 0]
  let covered = 0
  // A white sky and ground, times `ambient`, light the panel from all round.
  const fill = shot.ambient ?? 0
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const u = ((i + 0.5) / steps - 0.5) * panelSide
      const v = ((j + 0.5) / steps - 0.5) * panelSide
      const p: Vec3 = [
        center[0] + panelAcross[0] * u + depth[0] * v,
        center[1] + panelAcross[1] * u + depth[1] * v,
        center[2] + panelAcross[2] * u + depth[2] * v,
      ]
      const toward = sub(at, p)
      const r2 = dot(toward, toward)
      const r = Math.sqrt(r2)
      const cosE = dot(panelNormal, toward) / r
      const cosR = -dot(normal, toward) / r
      if (cosE <= 0 || cosR <= 0) continue
      if (shot.blocked && crosses(blocker, p, at)) continue
      const factor = (cosE * cosR * piece) / (Math.PI * r2)
      covered += factor
      const shaded = shot.lit === false || (shot.shade === true && crosses(shade, p, lampAt(away).position))
      const radiance = (shaded ? 0 : lampLight(away, p)) + fill
      light = [
        light[0] + factor * albedo[0] * radiance,
        light[1] + factor * albedo[1] * radiance,
        light[2] + factor * albedo[2] * radiance,
      ]
    }
  }
  return { light, covered }
}

// ─── the render ─────────────────────────────────────────────────────────────────────────────────

export const patches = {
  face: { at: [0.5, 0.15, 0] as Vec3, normal: [1, 0, 0] as Vec3 },
  low: { at: [0.5, -0.3, 0.25] as Vec3, normal: [1, 0, 0] as Vec3 },
  top: { at: [0, 0.5, 0] as Vec3, normal: [0, 1, 0] as Vec3 },
}

export const draw = (shot: Space.World, width: number, height: number) =>
  Effect.gen(function* () {
    const canvas = { width, height, rgba: new Uint8Array(width * height * 4) }
    yield* (yield* World[PrepareId]).fill(canvas, shot)
    return canvas.rgba
  })

/** The light a white surface shows at `at` in `rgba`, linear, averaged over 5 by 5 pixels. */
export const sample = (rgba: Uint8Array, width: number, height: number, camera: Space.Camera, at: Vec3) => {
  const point = Space.project(camera, { x: 0, y: 0, width, height }, at)
  if (point === undefined) return undefined
  const sum: [number, number, number] = [0, 0, 0]
  let count = 0
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const x = Math.round(point.x) + dx
      const y = Math.round(point.y) + dy
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const i = (y * width + x) * 4
      for (const c of [0, 1, 2] as const) sum[c] += decode(rgba[i + c] ?? 0)
      count++
    }
  }
  const [r, g, b] = linear(white)
  const light: Vec3 = [sum[0] / count / r, sum[1] / count / g, sum[2] / count / b]
  return light
}

/** Points all over the panel, its edges included. */
export const panelPoints = (away: number) => {
  const center = panelCenter(away)
  return Array.from({ length: 121 }, (_, k): Vec3 => {
    const u = ((k % 11) / 10 - 0.5) * panelSide
    const v = (Math.floor(k / 11) / 10 - 0.5) * panelSide
    return [center[0] + panelAcross[0] * u, center[1] + panelAcross[1] * u, center[2] + v]
  })
}

export const inPicture = (camera: Space.Camera, width: number, height: number, at: Vec3) => {
  const point = Space.project(camera, { x: 0, y: 0, width, height }, at)
  return point !== undefined && point.x >= 0 && point.y >= 0 && point.x < width && point.y < height
}
