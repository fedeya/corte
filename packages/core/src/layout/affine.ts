import type * as Drawn from "./drawn.ts"

/**
 * An affine map as SVG writes one: x' = a x + c y + e, y' = b x + d y + f.
 *
 * @category models
 */
export interface Affine {
  readonly a: number
  readonly b: number
  readonly c: number
  readonly d: number
  readonly e: number
  readonly f: number
}

export const identity: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

export const moved = (x: number, y: number): Affine => ({ a: 1, b: 0, c: 0, d: 1, e: x, f: y })

/** `outer` after `inner`: a point goes through `inner` first. */
export const compose = (outer: Affine, inner: Affine): Affine => ({
  a: outer.a * inner.a + outer.c * inner.b,
  b: outer.b * inner.a + outer.d * inner.b,
  c: outer.a * inner.c + outer.c * inner.d,
  d: outer.b * inner.c + outer.d * inner.d,
  e: outer.a * inner.e + outer.c * inner.f + outer.e,
  f: outer.b * inner.e + outer.d * inner.f + outer.f,
})

export const degrees = (angle: number) => (angle * Math.PI) / 180

// A transform has no tag: the matrix key tells the two forms apart.

/** Whether a transform is a matrix rather than parts. */
export const isMatrix = (transform: Drawn.Transform): transform is Drawn.Matrix =>
  "matrix" in transform && transform.matrix !== undefined

/**
 * A transform as an affine map, in one order: around the origin, a point is scaled, slanted by
 * skewX and then skewY, then turned.
 */
export const transformAffine = (transform: Drawn.Transform): Affine => {
  if (isMatrix(transform)) {
    const [a, b, c, d, e, f] = transform.matrix
    return { a, b, c, d, e, f }
  }
  const { scale, scaleX, scaleY, skewX, skewY, rotation, origin } = transform
  const across = (scale ?? 1) * (scaleX ?? 1)
  const down = (scale ?? 1) * (scaleY ?? 1)
  const turn = degrees(rotation ?? 0)
  const parts: ReadonlyArray<Affine> = [
    moved(origin?.x ?? 0, origin?.y ?? 0),
    { a: Math.cos(turn), b: Math.sin(turn), c: -Math.sin(turn), d: Math.cos(turn), e: 0, f: 0 },
    { a: 1, b: Math.tan(degrees(skewY ?? 0)), c: 0, d: 1, e: 0, f: 0 },
    { a: 1, b: 0, c: Math.tan(degrees(skewX ?? 0)), d: 1, e: 0, f: 0 },
    { a: across, b: 0, c: 0, d: down, e: 0, f: 0 },
    moved(-(origin?.x ?? 0), -(origin?.y ?? 0)),
  ]
  return parts.reduce((outer, inner) => compose(outer, inner), identity)
}

/** What a group's translate and transform do to its children, in the order renderers apply them. */
export const affineOf = ({ translate, transform }: Drawn.Group): Affine => {
  const offset = translate === undefined ? identity : moved(translate.x, translate.y)
  return transform === undefined ? offset : compose(offset, transformAffine(transform))
}

/**
 * The map that undoes this one, or nothing for one that flattens the plane to a line or a point. A
 * map that only shrinks the plane a great deal still has one: a group inside can scale it back up.
 */
export const invert = ({ a, b, c, d, e, f }: Affine): Affine | undefined => {
  const determinant = a * d - b * c
  const back = {
    a: d / determinant,
    b: -b / determinant,
    c: -c / determinant,
    d: a / determinant,
    e: (c * f - d * e) / determinant,
    f: (b * e - a * f) / determinant,
  }
  return Object.values(back).every(Number.isFinite) ? back : undefined
}

/** Where this map takes an individual point. */
export const pointThrough = ({ x, y }: Drawn.Point, { a, b, c, d, e, f }: Affine): Drawn.Point => ({
  x: a * x + c * y + e,
  y: b * x + d * y + f,
})
