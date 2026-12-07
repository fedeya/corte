// The burn, drawn: a hole's edge, wobbly and never a circle, its scorch and hot rim and the lamp
// through it; and the film jamming in the gate while the hole opens. Canvas drawing, for the moth's
// mounts (Moth.ts) to run.

import type { Hole } from "./Secret.ts"

/** A hole's edge, seeded so the hole left in the film keeps its shape from page to page. */
export const edgeOf = (seed: number) => {
  let s = Math.floor(seed) % 2_147_483_647 || 1
  const random = () => (s = (s * 16_807) % 2_147_483_647) / 2_147_483_647
  const waves = Array.from({ length: 6 }, (_, k) => ({
    k: 3 + k * 2 + Math.floor(random() * 2),
    a: 0.05 + (random() * 0.09) / (k + 1),
    p: random() * Math.PI * 2,
  }))
  return (angle: number) => 1 + waves.reduce((sum, wave) => sum + wave.a * Math.sin(wave.k * angle + wave.p), 0)
}

interface Shape {
  readonly x: number
  readonly y: number
  readonly edge: (angle: number) => number
}

const trace = (context: CanvasRenderingContext2D, shape: Shape, radius: number) => {
  context.beginPath()
  for (let i = 0; i <= 72; i++) {
    const angle = (i / 72) * Math.PI * 2
    const r = radius * shape.edge(angle)
    const x = shape.x + Math.cos(angle) * r
    const y = shape.y + Math.sin(angle) * r
    if (i === 0) context.moveTo(x, y)
    else context.lineTo(x, y)
  }
  context.closePath()
}

/** A burned hole of radius `r`: scorch, a hot rim, the lamp through it; `hot` cools it to a scar. */
const drawHole = (context: CanvasRenderingContext2D, shape: Shape, r: number, hot: number) => {
  const scorch = context.createRadialGradient(shape.x, shape.y, r * 0.8, shape.x, shape.y, r * 1.6 + 10)
  scorch.addColorStop(0, "rgba(46,22,6,0.95)")
  scorch.addColorStop(0.5, "rgba(90,48,14,0.55)")
  scorch.addColorStop(1, "rgba(120,70,20,0)")
  context.fillStyle = scorch
  trace(context, shape, r * 1.6 + 10)
  context.fill()
  context.save()
  context.shadowColor = `rgba(255,140,30,${0.9 * hot})`
  context.shadowBlur = 16 * hot
  context.fillStyle = hot > 0.5 ? "#ff9a2e" : "#3a1d08"
  trace(context, shape, r + 4)
  context.fill()
  context.restore()
  context.fillStyle = hot > 0.5 ? "#ffe7a8" : "#a8763c"
  trace(context, shape, r + 1.5)
  context.fill()
  context.fillStyle = "#fffdf4"
  trace(context, shape, r)
  context.fill()
}

/** Sizes `canvas` to `width` × `height` CSS pixels at the screen's density, and gives its context. */
const fit = (canvas: HTMLCanvasElement, width: number, height: number) => {
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
  }
  const context = canvas.getContext("2d")
  context?.setTransform(ratio, 0, 0, ratio, 0, 0)
  return context
}

/** The hole the burn left, cooled to a scar, drawn into `canvas` over a screen `width` × `height`. */
export const paintScar = (canvas: HTMLCanvasElement, width: number, height: number, hole: Hole) => {
  const context = fit(canvas, width, height)
  if (context === null) return
  context.clearRect(0, 0, width, height)
  drawHole(
    context,
    { x: hole.x * width, y: hole.y * height, edge: edgeOf(hole.seed) },
    hole.r * Math.min(width, height),
    0.2,
  )
}

/** How long the burn takes, from the jam to the film running again, in seconds. */
export const burnSeconds = 2.25
/** For a reader who asked for less motion: the moment of the burn shown still, and for how long. */
export const heldAt = 1.45
export const heldSeconds = 1.2
/** The widest the hole opens, as a fraction of the screen's shorter side. */
const widest = 0.085

/**
 * One frame of the burn, `t` seconds in, drawn into `canvas` over a screen `width` × `height`: the
 * frame `still` slips in the gate and sticks, shaking, and a hole opens at `at` (fractions of the
 * screen) as the lamp burns through; rethreaded, it slips back. Gives the layer's opacity: it fades
 * as the film runs on under it.
 */
export const paintBurn = (
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  still: CanvasImageSource,
  at: { readonly x: number; readonly y: number },
  seed: number,
  t: number,
  grain: number,
) => {
  const context = fit(canvas, width, height)
  if (context === null) return 0
  context.clearRect(0, 0, width, height)
  const slip =
    t < 0.45
      ? ((t * 9) % 1) * height * 0.18
      : t < 1.6
        ? height * 0.04 + Math.sin(t * 90) * 1.5
        : height * 0.04 * Math.max(0, 1 - (t - 1.6) / 0.25)
  context.drawImage(still, 0, slip - height, width, height)
  context.drawImage(still, 0, slip, width, height)
  context.fillStyle = "#0b0a09"
  context.fillRect(0, slip - 6, width, 8)
  context.fillStyle = `rgba(255,250,235,${t < 0.45 ? 0.08 + grain * 0.12 : 0.04})`
  context.fillRect(0, 0, width, height)
  const short = Math.min(width, height)
  const r = t < 0.5 ? 0 : Math.min(widest * short, Math.pow(t - 0.5, 1.4) * short * 0.12)
  if (r > 0) drawHole(context, { x: at.x * width, y: at.y * height + slip, edge: edgeOf(seed) }, r, t < 1.5 ? 1 : 0.6)
  return t < 1.85 ? 1 : Math.max(0, 1 - (t - 1.85) / 0.4)
}

/** The hole the burn leaves, at `at` (fractions of the screen). */
export const holeOf = (at: { readonly x: number; readonly y: number }, seed: number): Hole => ({
  x: at.x,
  y: at.y,
  r: widest,
  seed,
})
