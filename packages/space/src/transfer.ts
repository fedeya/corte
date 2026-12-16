import * as Schema from "effect/Schema"
import { maxPoints } from "@corte/core/internal/space-engine"
import type { Axes } from "@corte/core/internal/shader"
import type { Size } from "./computed.ts"
import { Column, type Domain, type ExpressionReads, type Population, fail, isColumn, isParameter } from "./step.ts"
import {
  type AnyInput,
  type CellRead,
  type Code,
  type HolePiece,
  type NeedsId,
  type NeedsOf,
  type OffsetRead,
  type ParticleRead,
  isCode,
  mapHoles,
  wgsl,
} from "./wgsl.ts"

type Box = { readonly cells: Axes<3>; readonly low: Axes<3>; readonly high: Axes<3>; readonly kernel: "quadratic" }

export interface Lattice {
  readonly position: Column<3, unknown, undefined>
  readonly cells: Axes<3>
  readonly low: Axes<3>
  readonly high: Axes<3>
  readonly width: Axes<3>
  readonly count: number
  readonly key: string
}

export interface TransferCall {
  readonly kind: "toGrid" | "toParticles"
  readonly lattice: Lattice
  readonly count: Population
  readonly reads: ReadonlyMap<string, Column>
  readonly program: {
    readonly name: string
    readonly outputs: ReadonlyArray<{ readonly name: string; readonly size: Size }>
    readonly code: Code<unknown>
  }
}

class PairValue {
  declare readonly [NeedsId]: (_: never) => OffsetRead
}
const isPairValue = Schema.is(Schema.instanceOf(PairValue))

type Field<D extends Domain> =
  | Column<Size, unknown, D>
  | {
      readonly size: Size
      readonly value: Code<ExpressionReads | OffsetRead | (D extends string ? CellRead : ParticleRead)>
    }
type Fields<D extends Domain> = Readonly<Record<string, Field<D>>>
type Reads<F> = F extends { readonly value: infer V } ? NeedsOf<V> : NeedsOf<F>
type Result<F extends Fields<Domain>, R, D extends Domain> = {
  readonly [K in keyof F]: Column<F[K]["size"], Extract<R | Reads<F[keyof F]>, AnyInput>, D>
}

const axes = (a: Axes<3>): Axes<3> => [Math.fround(a[0]), Math.fround(a[1]), Math.fround(a[2])]
const geometry = (position: Column<3, unknown, undefined>, options: Box): Lattice => {
  const invalid = (issue: string) => fail("Space.transfer", issue)
  if (!isColumn(position) || position.size !== 3 || position.grid !== undefined) {
    return invalid("give a three-component particle position column from update")
  }
  if (options.kernel !== "quadratic") return invalid('use kernel "quadratic"')
  if ([options.cells, options.low, options.high].some((a) => a.length !== 3)) {
    return invalid("give three axes for cells, low and high")
  }
  const cells: Axes<3> = [options.cells[0], options.cells[1], options.cells[2]]
  const count = cells[0] * cells[1] * cells[2]
  if (!cells.every((n) => Number.isInteger(n) && n >= 3) || count > maxPoints) {
    return invalid(`give at least three cells per axis and at most ${maxPoints} cells in total`)
  }
  const low = axes(options.low),
    high = axes(options.high)
  const spacing = (i: 0 | 1 | 2) => {
    const step = Math.fround((high[i] - low[i]) / cells[i])
    if (
      !Number.isFinite(step) ||
      step < 2 ** -126 ||
      Math.fround(low[i] + step) === low[i] ||
      Math.fround(high[i] - step) === high[i]
    ) {
      return invalid(`give axis ${"xyz"[i]} finite increasing bounds with distinct cells at f32 precision`)
    }
    return step
  }
  const width: Axes<3> = [spacing(0), spacing(1), spacing(2)]
  return { position, cells, low, high, width, count, key: [cells, low, high].join("/") }
}

/**
 * Connect a column of particle positions in a simulation update to a temporary
 * 3D grid. Give `cells` and the box's `low` and `high` corners as in `Space.grid`.
 * Each axis needs at least three cells. Keep particle positions at least one
 * cell inside the box, with the upper limit excluded.
 *
 * `toGrid` adds contributions to cell centers and `toParticles` samples the
 * result at the original positions. Both apply the same quadratic B-spline
 * weights over 27 cells. Each field takes a column or a `size` and a WGSL
 * expression. In an expression, `offset` is the cell center minus the particle
 * position in scene units in either direction. `cellSize` gives the cell widths
 * on the three axes in the same units. Cell rows run x fastest, then
 * y, then z. A compute with cell attributes produces columns on that grid.
 *
 * ```ts
 * import { Space } from "corte-video"
 *
 * export const Density = Space.simulation("Density", {
 *   state: { position: { size: 3 }, density: { size: 1 } },
 *   init: Space.wgsl`output.position = vec3f(0.5);`,
 *   update: ({ state }) => {
 *     const links = Space.transfer(state.position, {
 *       cells: [16, 16, 16], low: [0, 0, 0], high: [1, 1, 1], kernel: "quadratic",
 *     })
 *     const grid = links.toGrid({ mass: { size: 1, value: Space.wgsl`1.0` } })
 *     const d = links.cellSize
 *     const { density } = links.toParticles({
 *       density: { size: 1, value: Space.wgsl`${grid.mass} / (${d}.x * ${d}.y * ${d}.z)` },
 *     })
 *     return { position: state.position, density }
 *   },
 * })
 * ```
 *
 * @category constructors
 */
export const transfer = <R>(position: Column<3, R, undefined>, options: Box) => {
  const lattice = geometry(position, options)
  const offset = new PairValue()
  const cellSize = new PairValue()
  const build = <F extends Fields<Domain>, D extends Domain>(
    kind: TransferCall["kind"],
    fields: F,
    grid: D,
  ): Result<F, R, D> => {
    const name = `Space.transfer.${kind}`
    const { owner } = position
    const reads = new Map<string, Column>([["position", position]])
    const locals = new Map<Column, string>()
    const source = kind === "toGrid" ? undefined : lattice.key
    const bind = (value: HolePiece): HolePiece => {
      if (isPairValue(value)) {
        if (value === cellSize) return "width"
        if (value !== offset) return fail(name, "use the offset of this transfer")
        return "filmPairOffset"
      }
      if (isParameter(value) || isColumn(value)) {
        if (value.owner !== owner) return fail(name, "use inputs of the same simulation step")
        if (isParameter(value)) {
          return value.kind === "params"
            ? `filmParamsAt(filmStepNow).${value.key}`
            : `filmInput(filmParticle, filmStepNow, 0.0).${value.kind}`
        }
        if (value.grid !== source || value.count !== (kind === "toGrid" ? position.count : lattice.count)) {
          return fail(
            name,
            `${value.key} must come from ${kind === "toGrid" ? "the particle population of these positions" : "a grid with the same cells and bounds"}`,
          )
        }
        const local = locals.get(value) ?? `filmValue${locals.size}`
        locals.set(value, local)
        reads.set(local, value)
        return local
      }
      return isCode(value) ? mapHoles(value, bind) : value
    }
    const outputs = Object.entries(fields).map(([key, field]) => {
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key)) {
        return fail(name, `give "${key}" a WGSL identifier starting with a letter`)
      }
      const { size } = field
      if (![1, 2, 3, 4].includes(size)) return fail(name, `give ${key} a size from 1 to 4`)
      return { name: key, size }
    })
    if (!outputs.length) return fail(name, "give at least one field to transfer")
    const terms = outputs.map(({ name: key, size }) => {
      const field = fields[key]
      if (!field || (!isColumn(field) && !isCode(field.value))) {
        return fail(name, `give ${key} a column or a WGSL expression and its size`)
      }
      const value = bind(isColumn(field) ? field : field.value)
      const type = size === 1 ? "f32" : `vec${size}f`
      return wgsl`{
        let contribution: ${type} = (${value}
        );
        out.${key} += filmWeight * contribution;
      }`
    })
    const count = kind === "toGrid" ? lattice.count : position.count
    const call: TransferCall = { kind, lattice, reads, count, program: { name, outputs, code: wgsl`${terms}` } }
    const result = Object.fromEntries(
      outputs.map(({ name: key, size }) => [key, new Column(owner, { kind: "call", call }, key, size, count, grid)]),
    )
    const matches = (columns: Readonly<Record<string, Column>>): columns is Result<F, R, D> =>
      outputs.every(({ name: key, size }) => columns[key]?.size === size && columns[key]?.grid === grid)
    if (!matches(result)) return fail(name, "a transfer lost a field")
    return result
  }
  return {
    offset,
    cellSize,
    toGrid: <const F extends Fields<undefined>>(fields: F) => build("toGrid", fields, lattice.key),
    toParticles: <const F extends Fields<string>>(fields: F) => build("toParticles", fields, undefined),
  }
}
