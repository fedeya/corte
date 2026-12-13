import type * as Scene from "../scene.ts"

export const sum = (values: ReadonlyArray<number>) => values.reduce((total, value) => total + value, 0)

export const gaps = (gap: Scene.Gap | undefined) =>
  typeof gap === "number" ? { x: gap, y: gap } : { x: gap?.x ?? 0, y: gap?.y ?? 0 }

/** The level where what each wants, capped there, adds up to `room`: the shares of a crowded row. */
export const waterLevel = (wants: ReadonlyArray<number>, room: number, growing = 0) => {
  // What grows claims its weight times the level: a weight of 0.001 takes next to nothing, so
  // animating a weight up from 0 moves its neighbors smoothly.
  if (growing > 0) {
    let [low, high] = [0, room / growing]
    for (let step = 0; step < 60; step++) {
      const middle = (low + high) / 2
      if (sum(wants.map((want) => Math.min(want, middle))) + growing * middle > room) high = middle
      else low = middle
    }
    return low
  }
  if (sum(wants) <= room) return Number.POSITIVE_INFINITY
  const sorted = [...wants].sort((a, b) => a - b)
  let left = room
  for (const [index, want] of sorted.entries()) {
    const level = left / (sorted.length - index)
    if (want >= level) return level
    left -= want
  }
  return Number.POSITIVE_INFINITY
}
