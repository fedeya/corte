const arity = new Map<string, number>([
  ["M", 2],
  ["L", 2],
  ["H", 1],
  ["V", 1],
  ["C", 6],
  ["S", 4],
  ["Q", 4],
  ["T", 2],
  ["A", 7],
  ["Z", 0],
])

/** Reads SVG path data, including implicit segments and adjacent arc flags. */
export const scan = (data: string, visit?: (command: string, values: ReadonlyArray<number>) => void): boolean => {
  const commands = /[MmLlHhVvCcSsQqTtAaZz]/y
  const numbers = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y
  const flags = /[01]/y
  const whitespace = /[ \t\n\r]*/y
  let index = 0
  const read = (token: RegExp) => {
    token.lastIndex = index
    const match = token.exec(data)
    if (match === null) return undefined
    index = token.lastIndex
    return match[0]
  }

  let command = ""
  read(whitespace)
  while (index < data.length) {
    const explicit = read(commands)
    if (explicit === undefined) {
      if (command === "" || command.toUpperCase() === "Z") return false
    } else {
      if (command === "" && explicit.toUpperCase() !== "M") return false
      command = explicit
    }
    const upper = command.toUpperCase()
    const values: Array<number> = []
    const count = arity.get(upper) ?? 0
    for (let i = 0; i < count; i++) {
      read(whitespace)
      if ((i > 0 || explicit === undefined) && data[index] === ",") {
        index++
        read(whitespace)
      }
      const value = Number(read(upper === "A" && (i === 3 || i === 4) ? flags : numbers))
      if (!Number.isFinite(value)) return false
      values.push(value)
    }
    visit?.(command, values)
    if (upper === "M") command = command === "M" ? "L" : "l"
    read(whitespace)
  }
  return command !== ""
}

/**
 * Path data mapped by a scale and a move along each axis, `x` to `scaleX * x + moveX`, written in
 * absolute commands: how a path drawn in its own box is put where layout placed it, and stretched
 * from its viewBox to its box without stretching its stroke. An arc keeps its rotation, its radii
 * scaled by each axis, which is exact for an arc that isn't turned or a scale that's even.
 */
export const mapped = (
  data: string,
  {
    scaleX,
    scaleY,
    moveX,
    moveY,
  }: { readonly scaleX: number; readonly scaleY: number; readonly moveX: number; readonly moveY: number },
): string => {
  if (scaleX === 1 && scaleY === 1 && moveX === 0 && moveY === 0) return data
  const x = (value: number) => scaleX * value + moveX
  const y = (value: number) => scaleY * value + moveY
  const parts: Array<string> = []
  let current = { x: 0, y: 0 }
  let start = { x: 0, y: 0 }
  scan(data, (command, values) => {
    const relative = command !== command.toUpperCase()
    const upper = command.toUpperCase()
    const at = (dx: number, dy: number) => (relative ? { x: current.x + dx, y: current.y + dy } : { x: dx, y: dy })
    const v = (index: number) => values[index] ?? 0
    switch (upper) {
      case "M": {
        current = at(v(0), v(1))
        start = current
        parts.push(`M${x(current.x)} ${y(current.y)}`)
        break
      }
      case "L":
      case "T": {
        current = at(v(0), v(1))
        parts.push(`${upper}${x(current.x)} ${y(current.y)}`)
        break
      }
      case "H": {
        current = { x: relative ? current.x + v(0) : v(0), y: current.y }
        parts.push(`H${x(current.x)}`)
        break
      }
      case "V": {
        current = { x: current.x, y: relative ? current.y + v(0) : v(0) }
        parts.push(`V${y(current.y)}`)
        break
      }
      case "C": {
        const one = at(v(0), v(1))
        const two = at(v(2), v(3))
        current = at(v(4), v(5))
        parts.push(`C${x(one.x)} ${y(one.y)} ${x(two.x)} ${y(two.y)} ${x(current.x)} ${y(current.y)}`)
        break
      }
      case "S":
      case "Q": {
        const one = at(v(0), v(1))
        current = at(v(2), v(3))
        parts.push(`${upper}${x(one.x)} ${y(one.y)} ${x(current.x)} ${y(current.y)}`)
        break
      }
      case "A": {
        current = at(v(5), v(6))
        // A mirror along one axis runs the arc the other way round.
        const sweep = scaleX * scaleY < 0 ? 1 - v(4) : v(4)
        const arc = stretchedArc(v(0), v(1), v(2), scaleX, scaleY)
        parts.push(`A${arc.rx} ${arc.ry} ${arc.rotation} ${v(3)} ${sweep} ${x(current.x)} ${y(current.y)}`)
        break
      }
      case "Z": {
        current = start
        parts.push("Z")
        break
      }
    }
  })
  return parts.join(" ")
}

/**
 * An arc's ellipse stretched `scaleX` by `scaleY`: its radii and its turn, in degrees. Turned, a
 * stretch along the frame's axes isn't one along the ellipse's, so its axes are the stretched
 * ellipse's own, from the eigenvalues of M·Mᵀ, M the stretched ellipse's matrix.
 */
const stretchedArc = (rx: number, ry: number, rotation: number, scaleX: number, scaleY: number) => {
  const turn = (rotation * Math.PI) / 180
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)]
  if (Math.abs(sin) < 1e-12 || Math.abs(cos) < 1e-12 || Math.abs(Math.abs(scaleX) - Math.abs(scaleY)) < 1e-12) {
    // Along the axes, or stretched evenly: each radius scales by its own axis's stretch.
    const along = Math.abs(sin) < 1e-12 || Math.abs(Math.abs(scaleX) - Math.abs(scaleY)) < 1e-12
    return {
      rx: Math.abs(rx * (along ? scaleX : scaleY)),
      ry: Math.abs(ry * (along ? scaleY : scaleX)),
      rotation: scaleX * scaleY < 0 ? -rotation : rotation,
    }
  }
  const [a, b, c, d] = [scaleX * rx * cos, -scaleX * ry * sin, scaleY * rx * sin, scaleY * ry * cos]
  const [p, q, r] = [a * a + b * b, a * c + b * d, c * c + d * d]
  const middle = (p + r) / 2
  const spread = Math.hypot((p - r) / 2, q)
  return {
    rx: Math.sqrt(middle + spread),
    ry: Math.sqrt(Math.max(0, middle - spread)),
    rotation: (Math.atan2(2 * q, p - r) * 90) / Math.PI,
  }
}

// Every point a path's commands visit, control points included, the ones `S` and `T` reflect too,
// and the box of each arc's whole ellipse, with its radii scaled up as SVG scales radii too small
// to reach its end: a bounding box that may be a little generous around curves and arcs, never short.
const pathPoints = (d: string): ReadonlyArray<readonly [number, number]> => {
  const points: Array<readonly [number, number]> = []
  let x = 0
  let y = 0
  let start: readonly [number, number] = [0, 0]
  // The last segment's second control point, for `S` to reflect after a cubic, `T` after a quadratic.
  let cubic: readonly [number, number] | undefined
  let quadratic: readonly [number, number] | undefined
  const reflected = (control: readonly [number, number] | undefined): readonly [number, number] =>
    control === undefined ? [x, y] : [2 * x - control[0], 2 * y - control[1]]
  const valid = scan(d, (command, values) => {
    const upper = command.toUpperCase()
    const relative = command === command.toLowerCase()
    const base = (dx: number, dy: number): readonly [number, number] => (relative ? [x + dx, y + dy] : [dx, dy])
    const [x1 = 0, y1 = 0, x2 = 0, y2 = 0, x3 = 0, y3 = 0] = values
    let nextCubic: readonly [number, number] | undefined
    let nextQuadratic: readonly [number, number] | undefined
    switch (upper) {
      case "M":
      case "L": {
        const point = base(x1, y1)
        points.push(point)
        ;[x, y] = point
        if (upper === "M") start = point
        break
      }
      case "H": {
        x = relative ? x + x1 : x1
        points.push([x, y])
        break
      }
      case "V": {
        y = relative ? y + x1 : x1
        points.push([x, y])
        break
      }
      case "C": {
        const two = base(x2, y2)
        const end = base(x3, y3)
        points.push(base(x1, y1), two, end)
        nextCubic = two
        ;[x, y] = end
        break
      }
      case "S": {
        const one = reflected(cubic)
        const two = base(x1, y1)
        const end = base(x2, y2)
        points.push(one, two, end)
        nextCubic = two
        ;[x, y] = end
        break
      }
      case "Q": {
        const control = base(x1, y1)
        const end = base(x2, y2)
        points.push(control, end)
        nextQuadratic = control
        ;[x, y] = end
        break
      }
      case "T": {
        const control = reflected(quadratic)
        const end = base(x1, y1)
        points.push(control, end)
        nextQuadratic = control
        ;[x, y] = end
        break
      }
      case "A": {
        const [radiusX = 0, radiusY = 0, rotation = 0, large = 0, sweep = 0, endX = 0, endY = 0] = values
        const end = base(endX, endY)
        points.push(end, ...arcBox([x, y], end, { radiusX, radiusY, rotation, large, sweep }))
        ;[x, y] = end
        break
      }
      case "Z":
        ;[x, y] = start
        break
    }
    cubic = nextCubic
    quadratic = nextQuadratic
  })
  return valid ? points : []
}

// The corners of the box around an arc's whole ellipse, its center found as SVG finds it (SVG 1.1,
// F.6.5 and F.6.6): none when it's a line, as with a zero radius or the same start and end.
const arcBox = (
  [fromX, fromY]: readonly [number, number],
  [toX, toY]: readonly [number, number],
  arc: { radiusX: number; radiusY: number; rotation: number; large: number; sweep: number },
): ReadonlyArray<readonly [number, number]> => {
  let rx = Math.abs(arc.radiusX)
  let ry = Math.abs(arc.radiusY)
  if (rx === 0 || ry === 0 || (fromX === toX && fromY === toY)) return []
  const angle = (arc.rotation * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const halfX = (fromX - toX) / 2
  const halfY = (fromY - toY) / 2
  const x1 = cos * halfX + sin * halfY
  const y1 = -sin * halfX + cos * halfY
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
  if (lambda > 1) {
    rx *= Math.sqrt(lambda)
    ry *= Math.sqrt(lambda)
  }
  const sign = arc.large === arc.sweep ? -1 : 1
  const over = rx * rx * y1 * y1 + ry * ry * x1 * x1
  const coefficient = sign * Math.sqrt(Math.max(0, (rx * rx * ry * ry - over) / over))
  const centerX1 = (coefficient * rx * y1) / ry
  const centerY1 = (-coefficient * ry * x1) / rx
  const centerX = cos * centerX1 - sin * centerY1 + (fromX + toX) / 2
  const centerY = sin * centerX1 + cos * centerY1 + (fromY + toY) / 2
  const reachX = Math.hypot(rx * cos, ry * sin)
  const reachY = Math.hypot(rx * sin, ry * cos)
  return [
    [centerX - reachX, centerY - reachY],
    [centerX + reachX, centerY + reachY],
  ]
}

/**
 * The box a path's outline covers: every point its commands visit, control points included, so a
 * little generous around curves, never short. None for data that isn't a path.
 */
export const extent = (
  d: string,
): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | undefined => {
  const points = pathPoints(d)
  if (points.length === 0) return undefined
  // In a loop, not spread as arguments: a path can hold more points than a call takes arguments.
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of points) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return { left, top, right, bottom }
}
