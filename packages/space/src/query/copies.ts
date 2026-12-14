// A hierarchy over the placed copies of a frame's meshes, by the box each fills in the world: a
// ray or a point visits the copies near it, nearest first, and stops at the first that can't beat
// what it found. Each copy's own triangles are three-mesh-bvh's: this only holds their places.

/** The copies' boxes, six numbers each: the low corner, then the high one. */
export interface Tree {
  readonly count: number
  readonly low: Float64Array
  readonly high: Float64Array
  /** For a leaf, where its copies start in `order`, and how many; for a branch, its two children. */
  readonly first: Int32Array
  readonly size: Int32Array
  readonly order: Int32Array
}

const leaf = 4

export const build = (boxes: Float64Array): Tree => {
  const copies = boxes.length / 6
  const order = Int32Array.from({ length: copies }, (_, i) => i)
  const nodes = Math.max(1, 2 * copies)
  const low = new Float64Array(nodes * 3)
  const high = new Float64Array(nodes * 3)
  const first = new Int32Array(nodes)
  const size = new Int32Array(nodes)
  let count = 0
  const centres = new Float64Array(copies * 3)
  for (let c = 0; c < copies; c++) {
    for (let axis = 0; axis < 3; axis++) {
      centres[c * 3 + axis] = (boxes[c * 6 + axis] ?? 0) + (boxes[c * 6 + 3 + axis] ?? 0)
    }
  }
  const centre = (copy: number, axis: number) => centres[copy * 3 + axis] ?? 0
  const make = (from: number, to: number): number => {
    const node = count++
    let lx = Infinity,
      ly = Infinity,
      lz = Infinity,
      hx = -Infinity,
      hy = -Infinity,
      hz = -Infinity
    const cl = [Infinity, Infinity, Infinity]
    const ch = [-Infinity, -Infinity, -Infinity]
    for (let i = from; i < to; i++) {
      const c = order[i] ?? 0
      lx = Math.min(lx, boxes[c * 6] ?? 0)
      ly = Math.min(ly, boxes[c * 6 + 1] ?? 0)
      lz = Math.min(lz, boxes[c * 6 + 2] ?? 0)
      hx = Math.max(hx, boxes[c * 6 + 3] ?? 0)
      hy = Math.max(hy, boxes[c * 6 + 4] ?? 0)
      hz = Math.max(hz, boxes[c * 6 + 5] ?? 0)
      for (let axis = 0; axis < 3; axis++) {
        const m = centre(c, axis)
        cl[axis] = Math.min(cl[axis] ?? 0, m)
        ch[axis] = Math.max(ch[axis] ?? 0, m)
      }
    }
    low.set([lx, ly, lz], node * 3)
    high.set([hx, hy, hz], node * 3)
    const spread = [0, 1, 2].map((axis) => (ch[axis] ?? 0) - (cl[axis] ?? 0))
    const axis = spread.indexOf(Math.max(...spread))
    if (to - from <= leaf || !((spread[axis] ?? 0) > 0)) {
      first[node] = from
      size[node] = to - from
      return node
    }
    // Halve the copies along the axis their centres spread most on. Equal centres keep their
    // order, so the same copies make the same tree.
    const part = Array.from(order.subarray(from, to)).sort((a, b) => centre(a, axis) - centre(b, axis) || a - b)
    order.set(part, from)
    const middle = (from + to) >> 1
    const left = make(from, middle)
    const right = make(middle, to)
    first[node] = left
    size[node] = -right - 1
    return node
  }
  make(0, copies)
  return { count: copies, low, high, first, size, order }
}

// Where a ray enters a node's box, or NaN when it misses it before `far`: the slab test.
const entry = (tree: Tree, node: number, o: ArrayLike<number>, inverse: ArrayLike<number>, far: number) => {
  let near = 0
  let out = far
  for (let axis = 0; axis < 3; axis++) {
    const d = inverse[axis] ?? 0
    const a = ((tree.low[node * 3 + axis] ?? 0) - (o[axis] ?? 0)) * d
    const b = ((tree.high[node * 3 + axis] ?? 0) - (o[axis] ?? 0)) * d
    // NaN, from a ray along a face of the box, leaves the bound as it was.
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    if (lo > near) near = lo
    if (hi < out) out = hi
  }
  return near <= out ? near : Number.NaN
}

const pointDistance = (tree: Tree, node: number, p: ArrayLike<number>) => {
  let sum = 0
  for (let axis = 0; axis < 3; axis++) {
    const v = p[axis] ?? 0
    const d = Math.max((tree.low[node * 3 + axis] ?? 0) - v, 0, v - (tree.high[node * 3 + axis] ?? 0))
    sum += d * d
  }
  return Math.sqrt(sum)
}

/**
 * Visit the copies a ray's boxes reach, nearer boxes first. `visit` takes a copy and the farthest a
 * meeting may still be, and returns the new farthest: what it found, when it found something nearer.
 */
export const alongRay = (
  tree: Tree,
  origin: ArrayLike<number>,
  direction: ArrayLike<number>,
  far: number,
  visit: (copy: number, far: number) => number,
) => {
  if (tree.count === 0) return
  const inverse = [1 / (direction[0] ?? 0), 1 / (direction[1] ?? 0), 1 / (direction[2] ?? 0)]
  let limit = far
  const walk = (node: number, enters: number) => {
    // A box it misses, or enters past what it already met, holds nothing nearer.
    if (!(enters <= limit)) return
    const size = tree.size[node] ?? 0
    if (size >= 0) {
      const from = tree.first[node] ?? 0
      for (let i = from; i < from + size; i++) limit = visit(tree.order[i] ?? 0, limit)
      return
    }
    const left = tree.first[node] ?? 0
    const right = -size - 1
    const a = entry(tree, left, origin, inverse, limit)
    const b = entry(tree, right, origin, inverse, limit)
    if (a <= b || Number.isNaN(b)) {
      walk(left, a)
      walk(right, b)
    } else {
      walk(right, b)
      walk(left, a)
    }
  }
  walk(0, entry(tree, 0, origin, inverse, limit))
}

/** Visit the copies whose boxes come nearer a point than `within`, nearer boxes first. */
export const nearPoint = (
  tree: Tree,
  point: ArrayLike<number>,
  within: number,
  visit: (copy: number, within: number) => number,
) => {
  if (tree.count === 0) return
  let limit = within
  const walk = (node: number, distance: number) => {
    if (distance >= limit) return
    const size = tree.size[node] ?? 0
    if (size >= 0) {
      const from = tree.first[node] ?? 0
      for (let i = from; i < from + size; i++) limit = visit(tree.order[i] ?? 0, limit)
      return
    }
    const left = tree.first[node] ?? 0
    const right = -size - 1
    const a = pointDistance(tree, left, point)
    const b = pointDistance(tree, right, point)
    if (a <= b) {
      walk(left, a)
      walk(right, b)
    } else {
      walk(right, b)
      walk(left, a)
    }
  }
  walk(0, pointDistance(tree, 0, point))
}
