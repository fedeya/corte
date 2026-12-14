import * as Predicate from "effect/Predicate"
import * as SchemaAST from "effect/SchemaAST"

/** The kind of number a parameter holds on the GPU. */
export type Scalar = "f32" | "i32" | "u32" | "bool"

/**
 * How a parameter is laid out on the GPU: a scalar, a vector of 2 to 4, or a matrix of 2 to 4
 * columns of 2 to 4 floats. A color is 3 floats, converted from its CSS text.
 */
export interface ParamShape {
  readonly scalar: Scalar
  /** A matrix's columns, 1 for a scalar or a vector. */
  readonly columns: 1 | 2 | 3 | 4
  /** The numbers in each column: 1 for a scalar, 2 to 4 for a vector or a matrix's columns. */
  readonly rows: 1 | 2 | 3 | 4
  readonly color: boolean
}

const count = (n: number): 1 | 2 | 3 | 4 | undefined => (n === 1 || n === 2 || n === 3 || n === 4 ? n : undefined)

// The range `Schema.isUint32()` checks, which makes a whole number a `u32`.
const uint32 = { minimum: 0, maximum: 2 ** 32 - 1 }

// What a number's checks say about it, as Effect's own checks represent themselves: whole, and
// in the range of a `u32`.
const numberScalar = (checks: SchemaAST.Checks | undefined): Scalar => {
  let whole = false
  let unsigned = false
  const visit = (check: SchemaAST.Check<unknown>): void => {
    if (check._tag === "FilterGroup") {
      check.checks.forEach(visit)
      return
    }
    const representation = check.annotations?.representation
    if (representation === undefined) return
    const { id, payload } = representation
    if (id === "effect/schema/isInt") whole = true
    if (id === "effect/schema/isBetween" && Predicate.hasProperty(payload, "minimum")) {
      unsigned ||=
        payload.minimum === uint32.minimum &&
        Predicate.hasProperty(payload, "maximum") &&
        payload.maximum === uint32.maximum
    }
  }
  checks?.forEach(visit)
  return !whole ? "f32" : unsigned ? "u32" : "i32"
}

const same = (a: ParamShape, b: ParamShape) =>
  a.scalar === b.scalar && a.columns === b.columns && a.rows === b.rows && a.color === b.color

/**
 * How a parameter's schema lays it out on the GPU, or nothing for a schema it can't hold: a number
 * is a float, a whole one (`Schema.Int`) an `i32`, and one checked by `Schema.isUint32()` a `u32`;
 * a boolean a `bool`; a CSS color 3 floats; a tuple of 2 to 4 of one of those a vector; and a
 * tuple of 2 to 4 float vectors of one length a matrix, a vector a column.
 */
export const shapeOf = (ast: SchemaAST.AST): ParamShape | undefined => {
  const type = SchemaAST.toType(ast)
  switch (type._tag) {
    case "Number":
      return { scalar: numberScalar(type.checks), columns: 1, rows: 1, color: false }
    case "Boolean":
      return { scalar: "bool", columns: 1, rows: 1, color: false }
    case "String":
      return { scalar: "f32", columns: 1, rows: 3, color: true }
    case "Literal":
      return typeof type.literal === "number"
        ? { scalar: "f32", columns: 1, rows: 1, color: false }
        : typeof type.literal === "boolean"
          ? { scalar: "bool", columns: 1, rows: 1, color: false }
          : typeof type.literal === "string"
            ? { scalar: "f32", columns: 1, rows: 3, color: true }
            : undefined
    case "Union": {
      const shapes = type.types.map(shapeOf)
      const [first] = shapes
      return first !== undefined && shapes.every((shape) => shape !== undefined && same(shape, first))
        ? first
        : undefined
    }
    case "Arrays": {
      const length = count(type.elements.length)
      if (type.rest.length > 0 || length === undefined || length === 1) return undefined
      const shapes = type.elements.map(shapeOf)
      const [first] = shapes
      if (first === undefined || !shapes.every((shape) => shape !== undefined && same(shape, first))) return undefined
      if (first.color || first.columns > 1) return undefined
      if (first.rows === 1) return { scalar: first.scalar, columns: 1, rows: length, color: false }
      return first.scalar === "f32" ? { scalar: "f32", columns: length, rows: first.rows, color: false } : undefined
    }
    default:
      return undefined
  }
}

/** The WGSL type a parameter of this shape is read as. */
export const wgslType = ({ scalar, columns, rows }: ParamShape): string => {
  if (columns > 1) return `mat${columns}x${rows}f`
  if (rows === 1) return scalar
  return scalar === "bool" ? `vec${rows}<bool>` : `vec${rows}${scalar.slice(0, 1)}`
}

/** The numbers a parameter of this shape takes: each column's, in order. */
export const floatsOf = ({ columns, rows }: ParamShape): number => columns * rows

/** How a parameter's shape reads as a sentence, for an error. */
export const describe = (shape: ParamShape): string => {
  if (shape.color) return "an opaque CSS color"
  const kind =
    shape.scalar === "bool"
      ? "boolean"
      : shape.scalar === "f32"
        ? "number"
        : shape.scalar === "u32"
          ? "whole number from 0"
          : "whole number"
  if (shape.columns > 1) return `${shape.columns} columns of ${shape.rows} numbers`
  return shape.rows === 1 ? `a ${kind}` : `${shape.rows} ${kind}s`
}

/**
 * A parameter's value as the numbers the GPU reads, a matrix column after column, a boolean 1 or
 * 0, or what's wrong with it. A color is left to the caller, which converts it as its renderer reads
 * colors.
 */
export const numbersOf = (shape: ParamShape, value: unknown): ReadonlyArray<number> | string => {
  const flat: Array<unknown> =
    shape.columns > 1 && Array.isArray(value) ? value.flat() : Array.isArray(value) ? value : [value]
  if (flat.length !== floatsOf(shape)) return `give ${describe(shape)}`
  const numbers: Array<number> = []
  for (const entry of flat) {
    if (shape.scalar === "bool") {
      if (!Predicate.isBoolean(entry)) return `give ${describe(shape)}`
      numbers.push(entry ? 1 : 0)
      continue
    }
    if (!Predicate.isNumber(entry) || !Number.isFinite(Math.fround(entry))) return "give finite GPU values"
    if (shape.scalar !== "f32") {
      const [low, high] = shape.scalar === "u32" ? [0, 2 ** 32 - 1] : [-(2 ** 31), 2 ** 31 - 1]
      if (!Number.isInteger(entry) || entry < low || entry > high) {
        return `give whole numbers from ${low} to ${high}, as a ${shape.scalar} holds`
      }
    }
    numbers.push(entry)
  }
  return numbers
}

const sized = (digit: string | undefined) => count(Number(digit))

/** The shape a WGSL parameter type holds, as `wgslType` writes it, or nothing for another type. */
export const shapeOfWgsl = (type: string): ParamShape | undefined => {
  const matrix = /^mat([234])x([234])f$/.exec(type)
  if (matrix !== null) {
    const columns = sized(matrix[1])
    const rows = sized(matrix[2])
    return columns === undefined || rows === undefined ? undefined : { scalar: "f32", columns, rows, color: false }
  }
  if (type === "f32" || type === "i32" || type === "u32" || type === "bool") {
    return { scalar: type, columns: 1, rows: 1, color: false }
  }
  const vector = /^vec([234])(?:([fiu])|<bool>)$/.exec(type)
  const rows = sized(vector?.[1])
  if (vector === null || rows === undefined) return undefined
  const scalar = vector[2] === "f" ? "f32" : vector[2] === "i" ? "i32" : vector[2] === "u" ? "u32" : "bool"
  return { scalar, columns: 1, rows, color: false }
}

/** Whether a parameter of this shape holds whole numbers, which travel exactly in two halves. */
export const isWhole = ({ scalar }: ParamShape): boolean => scalar === "i32" || scalar === "u32"

/**
 * The vec4 slots a parameter of this shape takes on the GPU: one a column, and two for whole
 * numbers, their low 16 bits in the first and their high 16 bits in the second.
 */
export const slotsOf = (shape: ParamShape): number => (isWhole(shape) ? 2 : shape.columns)

/**
 * Whole numbers as two runs of floats that hold them exactly, whatever their 32 bits: the low 16
 * bits of each, then the high 16 bits of each, as the GPU and Skia put them back together.
 */
export const halves = (numbers: ReadonlyArray<number>): ReadonlyArray<number> => {
  const bits = numbers.map((n) => n >>> 0)
  return [...bits.map((n) => n & 0xff_ff), ...bits.map((n) => n >>> 16)]
}
