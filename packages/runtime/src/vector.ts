export type Vec = readonly [number, number, number]

export const subtract = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

export const unit = (a: Vec): Vec => {
  const length = Math.hypot(a[0], a[1], a[2])
  return length === 0 ? [0, 0, 0] : [a[0] / length, a[1] / length, a[2] / length]
}

// Turns read back: the degrees Space's placements turn by, Rz · Ry · Rx, from where a turn carries
// the three axes. Space reads a swing back with it, and Physics a body's turn.

/** A turn as where it carries +x, +y and +z: its matrix's columns, each one long, square to each other. */
export type Basis = readonly [Vec, Vec, Vec]

/** An angle in (-180, 180]. */
const wrap = (degrees: number) => 180 - ((((180 - degrees) % 360) + 360) % 360)

/**
 * The degrees round x, then y, then z whose turn Rz · Ry · Rx carries the axes as `basis` says.
 * The turn round z is read first, then y, then x from what z and y leave, so each angle agrees
 * with the others even where y is a quarter turn and x and z turn round the same line. Of the two
 * triples every turn has, it gives the one with the least turning: [0, 180, 0] rather than
 * [180, 0, 180], as a person would write it.
 */
export const turnsOf = ([x, y, z]: Basis): Vec => {
  const across = Math.hypot(x[0], x[1])
  const aroundZ = across < 1e-12 ? 0 : Math.atan2(x[1], x[0])
  const aroundY = Math.atan2(-x[2], across)
  const [cosine, sine] = [Math.cos(aroundZ), Math.sin(aroundZ)]
  const aroundX = Math.atan2(sine * z[0] - cosine * z[1], cosine * y[1] - sine * y[0])
  const toDegrees = 180 / Math.PI
  const near: Vec = [aroundX * toDegrees, aroundY * toDegrees, aroundZ * toDegrees]
  const far: Vec = [wrap(near[0] + 180), wrap(180 - near[1]), wrap(near[2] + 180)]
  const turning = (turns: Vec) => Math.abs(turns[0]) + Math.abs(turns[1]) + Math.abs(turns[2])
  const [a, b, c] = turning(far) < turning(near) ? far : near
  // `+ 0` makes -0 a plain 0.
  return [a + 0, b + 0, c + 0]
}

/** Where the turn of a unit quaternion `[x, y, z, w]` carries +x, +y and +z. */
export const basisOf = ([x, y, z, w]: readonly [number, number, number, number]): Basis => [
  [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)],
  [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)],
  [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)],
]
