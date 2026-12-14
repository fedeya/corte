import { InvalidPartError } from "@corte/core/Space"
import type { Call } from "./pass.ts"

// Visible copies and material runs can be a subset of the authored rows.
// Always index against the entire source, even for a single named surface.
export const checkColumns = (call: Call, at: string, instances: number, vertices: number | undefined) => {
  for (const column of call.attributes ?? []) {
    const { name, step, size } = column
    const rows = step === "instance" ? instances : vertices
    const given = "computed" in column ? column.computed.run.count : column.values.length / size
    if (rows !== undefined && rows !== given) {
      throw new InvalidPartError({
        at,
        field: "shader",
        named: call.name,
        issue:
          "computed" in column
            ? `${call.name}: attribute ${name} needs ${rows} ${step} rows, and ${column.computed.run.name}.${column.computed.output} has ${given}: give its run a count of ${rows}`
            : `${call.name}: attribute ${name} needs ${rows} ${step} rows of ${size} floats, got ${column.values.length} floats`,
      })
    }
  }
}

export const describeShader = ({ attributes, ...call }: Call) => ({
  ...call,
  ...(attributes
    ? {
        attributes: attributes.map((column) =>
          "computed" in column
            ? {
                name: column.name,
                step: column.step,
                size: column.size,
                count: column.computed.run.count,
                bytes: 0,
                computed: column.computed.run.name + "." + column.computed.output,
              }
            : {
                name: column.name,
                step: column.step,
                size: column.size,
                count: column.values.length / column.size,
                bytes: column.values.length * Float32Array.BYTES_PER_ELEMENT,
                first: column.values.slice(0, column.size),
              },
        ),
      }
    : {}),
})

// A skinned primitive beside a morph target gets its own compact deformation
// samples. Their order follows triangle traversal, which can skip or reorder
// mesh vertices. Gather a column once for all material runs of that primitive.
export const gatherColumns = (rows: ReadonlyArray<number>) => {
  const cache = new WeakMap<object, ReadonlyArray<number>>()
  return (column: { readonly size: number; readonly values: ReadonlyArray<number> }) => {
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
