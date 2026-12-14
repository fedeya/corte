import { InvalidPartError } from "@corte/core/Space"
import type { Call } from "./pass.ts"

// Visible copies and material runs can be a subset of the authored rows.
// Always index against the entire source, even for a single named surface.
export const checkColumns = (call: Call, at: string, instances: number, vertices: number | undefined) => {
  for (const { name, step, size, values } of call.attributes ?? []) {
    const rows = step === "instance" ? instances : vertices
    if (rows !== undefined && rows * size !== values.length) {
      throw new InvalidPartError({
        at,
        field: "shader",
        named: call.name,
        issue: `${call.name}: attribute ${name} needs ${rows} ${step} rows of ${size} floats, got ${values.length} floats`,
      })
    }
  }
}

export const describeShader = ({ attributes, ...call }: Call) => ({
  ...call,
  ...(attributes
    ? {
        attributes: attributes.map(({ values, ...field }) => ({
          ...field,
          count: values.length / field.size,
          bytes: values.length * Float32Array.BYTES_PER_ELEMENT,
          first: values.slice(0, field.size),
        })),
      }
    : {}),
})

// A skinned primitive beside a morph target gets its own compact deformation
// samples. Their order follows triangle traversal, which can skip or reorder
// mesh vertices. Gather a column once for all material runs of that primitive.
export const gatherColumns = (rows: ReadonlyArray<number>) => {
  const cache = new WeakMap<object, ReadonlyArray<number>>()
  return (column: NonNullable<Call["attributes"]>[number]) => {
    const known = cache.get(column)
    if (known) return known
    const { size, values } = column
    const local = new Array<number>(rows.length * size)
    for (const [index, row] of rows.entries()) {
      for (let i = 0; i < size; i++) local[index * size + i] = values[row * size + i] ?? 0
    }
    cache.set(column, local)
    return local
  }
}
