import * as Easing from "../easing.ts"
import type * as Scene from "../scene.ts"

type Sample = readonly [fraction: number, width: number]

/** Send the renderer and the region builder the same piecewise-linear profile. Retain the
 * authored knots, including the two sides of a step. Subdivide eased spans in width units. */
export const profile = ({ width }: Scene.StrokeGeometry) => {
  if (typeof width === "number") return { width }
  const [first, ...rest] = width
  const samples: Array<Sample> = []
  let peak = 0
  let previous: Sample | undefined
  const push = (at: number, value: number) => {
    // Clip the interpolated width at zero, including where it crosses zero
    // between two authored points. Clamping just the knots changes the slope.
    if (previous !== undefined && previous[1] * value < 0) {
      const [x, y] = previous
      samples.push([x + (at - x) * (y / (y - value)), 0])
    }
    previous = [at, value]
    peak = Math.max(peak, value)
    samples.push([at, Math.max(0, value)])
  }
  const span = (from: number, start: number, to: number, end: number, easing?: Easing.Easing): void => {
    if (easing !== undefined && to > from && start !== end) {
      // Flatten authored pieces in their own coordinates before approximating
      // smooth curves. A peak or jump can lie entirely between two probes.
      if (easing._tag === "Piecewise") {
        let x = from
        let y = start
        for (const [at, value, curve] of easing.points.slice(1)) {
          const nextX = at === 1 ? to : from + (to - from) * at
          const nextY = value === 1 ? end : start + (end - start) * value
          span(x, y, nextX, nextY, curve)
          x = nextX
          y = nextY
        }
        return
      }
      const evaluate = (t: number) => start + (end - start) * Easing.evaluate(easing, t)
      const divide = (a: number, b: number, left: number, right: number, depth: number): void => {
        const mid = (a + b) / 2
        const value = evaluate(mid)
        if (depth < 4 || (depth < 16 && Math.abs(value - (left + right) / 2) > 0.025)) {
          divide(a, mid, left, value, depth + 1)
          push(from + (to - from) * mid, value)
          divide(mid, b, value, right, depth + 1)
        }
      }
      divide(0, 1, start, end, 0)
    }
    push(to, end)
  }
  let [from, start] = first
  push(from, start)
  for (const [to, end, easing] of rest) {
    span(from, start, to, end, easing)
    from = to
    start = end
  }
  return { width: peak, profile: samples }
}
