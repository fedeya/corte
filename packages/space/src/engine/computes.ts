import type {
  ComputedColumn,
  ComputeRun,
  ComputeSummary,
  DataBinding,
  Definition,
  GridBinding,
} from "@corte/core/internal/space-engine"
import { floatsOf, halves, isWhole, numbersOf, shapeOfWgsl, slotsOf } from "@corte/core/internal/space-engine"
import type { Uniform } from "@corte/core/Pixels"
import type { Shape } from "@corte/core/Space"
import { INSTANCE_FLOATS, INSTANCE_HEADER, type WorldSettings } from "../internal/generated/space-native.ts"
import type { Bounds } from "../computed.ts"
import type { Copies } from "../world.ts"
import * as M from "./math.ts"
import { type Buffers, isFloats } from "./points.ts"

// What a frame asks the GPU to compute before it draws: the runs its columns come from, in an
// order where each run comes after the runs it reads, and the clouds packed from columns. A run
// is named by value, so the same program with the same values, count and inputs runs once,
// however many clouds and shaders read it.

/** Room a run or a pack writes on the GPU: a column of `floats` the frame uploads nothing for. */
export interface Written {
  readonly _tag: "Written"
  readonly floats: number
}
const room = (floats: number): Written => ({ _tag: "Written", floats })
const isWritten = (key: Key): key is Written => "_tag" in key

/** A simulation read in a frame, whose columns are named as the frame reads its fields. */
type SimulationCall = Omit<WorldSettings["simulations"][number], "outputs"> & { readonly outputs: Array<number> }

/** A column's key in a frame: numbers it uploads, or room the GPU writes. */
export type Key = ReadonlyArray<number> | Float32Array | Written

export interface Work {
  /** The frame's columns, numbered in the order they were first named. */
  readonly attributes: Map<Key, number>
  readonly densities: Set<number>
  readonly computes: Array<WorldSettings["computes"][number]>
  readonly isosurfaces: Map<string, { readonly index: number; readonly job: WorldSettings["isosurfaces"][number] }>
  readonly packs: Array<WorldSettings["packs"][number]>
  /** Copies of things placed on the GPU from columns, after the computes. */
  readonly copies: Array<WorldSettings["copies"][number]>
  /** The simulations read, each run once a moment, with the columns of their state the frame reads. */
  readonly simulations: Array<SimulationCall>
  /** Each run's output columns, by the run's value. */
  readonly runs: Map<string, ReadonlyMap<string, number>>
}

export const work = (): Work => ({
  attributes: new Map(),
  densities: new Set(),
  computes: [],
  isosurfaces: new Map(),
  packs: [],
  copies: [],
  simulations: [],
  runs: new Map(),
})

/** A run of no elements writes nothing; whatever reads it reads one zero, and draws nothing. */
const none = Float32Array.of(0)

/** The column a key names in the frame, numbered the first time. */
export const columnFor = (frame: Pick<Work, "attributes">, key: Key) => {
  let index = frame.attributes.get(key)
  if (index === undefined) {
    index = frame.attributes.size
    frame.attributes.set(key, index)
  }
  return index
}

// Only the GPU checks get room for rounding. Keep the declared box for inspection,
// culling and shadows. Round each operation as f32 and keep even extreme limits finite.
const maxF32 = (2 - 2 ** -23) * 2 ** 127
const tolerance = Math.fround(1e-5)
const limit = (value: number, direction: -1 | 1) => {
  const x = Math.fround(value)
  const slack = Math.fround(tolerance * Math.max(1, Math.abs(x)))
  return Math.fround(Math.max(-maxF32, Math.min(maxF32, x + direction * slack)))
}
export const checkLimits = (box: Bounds) => ({
  low: box.low.map((x) => limit(x, -1)),
  high: box.high.map((x) => limit(x, 1)),
})

const packedLimits = (box: Bounds | undefined, name: string, size: number, fail: (message: string) => Error) => {
  if (box === undefined) return []
  if (box.low.length !== size || box.high.length !== size) throw fail(`bounds of ${name} need ${size} numbers each`)
  const { low, high } = checkLimits(box)
  return [...low, ...high]
}

/** The vec4s a parameter of a WGSL type takes: one a column, two for whole numbers. */
export const slotsOfType = (type: string): number => {
  const shape = shapeOfWgsl(type)
  return shape === undefined ? 1 : slotsOf(shape)
}

/**
 * A program's parameter values as the GPU reads them, a vec4 a column: a scalar or a vector one,
 * a matrix one a column, whole numbers two; colors in linear light, booleans 1 or 0.
 */
export const uniforms = (
  params: Definition["params"],
  values: Readonly<Record<string, Uniform>>,
  problem: (message: string) => Error,
) => {
  const out: Array<number> = []
  for (const [key, type] of params) {
    const shape = shapeOfWgsl(type)
    if (shape === undefined) throw problem(`The parameter ${key} has no GPU type: ${type}`)
    const value = values[key]
    if (value === undefined) throw problem("Missing parameter " + key)
    const numbers = typeof value === "string" ? M.linear(value) : numbersOf(shape, value)
    if (typeof numbers === "string" || numbers.length !== floatsOf(shape)) {
      throw problem(`Invalid value for ${key}${typeof numbers === "string" ? `: ${numbers}` : ""}`)
    }
    // Whole numbers go in two vec4s, their low halves then their high halves; the rest a vec4 a column.
    const laid = isWhole(shape) ? halves(numbers) : numbers
    const rows = shape.rows
    for (let column = 0; column < slotsOf(shape); column++) {
      out.push(...[0, 1, 2, 3].map((row) => (row < rows ? (laid[column * rows + row] ?? 0) : 0)))
    }
  }
  return out
}

interface Sources {
  readonly programs: ReadonlyMap<string, { readonly index: number; readonly definition: Definition }>
  readonly buffers: Buffers | undefined
  readonly problem: (message: string) => Error
}

/** An array the shot holds, as a column of the frame. */
export const heldColumn = (frame: Work, key: string, floats: number, { buffers, problem }: Sources) => {
  const held = buffers?.get(key)
  if (held === undefined || held.data.length !== floats) {
    throw problem(`The source holds no array of ${floats} numbers named "${key}": give arrays in a Space view`)
  }
  return columnFor(frame, held.data)
}

const edges = { clamp: 0, repeat: 1, zero: 2 } as const
type DataCall = WorldSettings["computes"][number]["data"][number]

/**
 * What a call gives the inputs its program reads by position, as the GPU reads them: a column of
 * numbers each, or, for a 2D grid of four floats, a picture, which `picture` numbers among the
 * frame's and which only a material or an effect can read.
 */
export const dataCalls = (
  frame: Work,
  inputs: Definition["inputs"],
  data: Readonly<Record<string, DataBinding>>,
  sources: Sources,
  picture?: (name: string, read: "color" | "data") => number,
) => {
  const pictures: Array<number> = []
  const ones: readonly [number, number, number] = [1, 1, 1]
  const zeros: readonly [number, number, number] = [0, 0, 0]
  const placeholder = { cells: ones, low: zeros, high: ones, parts: [] }
  const numbers = (values: string | ComputedColumn, floats: number) =>
    floats === 0
      ? columnFor(frame, none)
      : typeof values === "string"
        ? heldColumn(frame, values, floats, sources)
        : computedColumn(frame, values, sources)
  const axis = (values: ReadonlyArray<number>, rest: number, i: number) => values[i] ?? rest
  const trio = (f: (i: number) => number): [number, number, number] => [f(0), f(1), f(2)]
  // The renderer reads each number at its cell's middle: numbers on a lattice's corners sit at the
  // middles of cells half a cell wider on each side.
  const half = (given: GridBinding, i: number) =>
    given.at === "corners" && i < given.cells.length
      ? (axis(given.high, 1, i) - axis(given.low, 0, i)) / (2 * (axis(given.cells, 1, i) - 1))
      : 0
  const grid = (given: GridBinding, size: number): DataCall => ({
    ...placeholder,
    column: numbers(given.values, given.cells.reduce((all, n) => all * n, 1) * size),
    cells: [axis(given.cells, 1, 0), axis(given.cells, 1, 1), axis(given.cells, 1, 2)],
    low: trio((i) => axis(given.low, 0, i) - half(given, i)),
    high: trio((i) => axis(given.high, 1, i) + half(given, i)),
    edge: edges[given.edge],
  })
  const calls = inputs.map((input): DataCall => {
    const given = data[input.name]
    if (given === undefined) throw sources.problem(`give inputs.${input.name}`)
    if (input.kind === "picture") {
      if (given.kind !== "picture") throw sources.problem(`${input.name} reads a picture`)
      if (picture === undefined) {
        throw sources.problem(`${input.name} holds a picture, which only a material or an effect reads`)
      }
      pictures.push(picture(given.picture, given.read))
      return { ...placeholder, column: -1, edge: edges[given.edge] }
    }
    if (input.kind === "list" && given.kind === "list") {
      return {
        ...placeholder,
        column: numbers(given.values, given.count * input.size),
        cells: [given.count, 1, 1],
        edge: 0,
      }
    }
    if (input.kind === "grid" && given.kind === "grid") return grid(given, input.size)
    if (input.kind === "grids" && given.kind === "grids") {
      return {
        ...placeholder,
        column: -1,
        cells: [given.grids.length, 1, 1],
        edge: 0,
        parts: given.grids.map((one) => grid(one, input.size)),
      }
    }
    throw sources.problem(`${input.name} reads a ${input.kind}, and is given a ${given.kind}`)
  })
  return { calls, pictures }
}

/** The columns a run writes, running it once in the frame, after the runs it reads. */
const runOf = (frame: Work, run: ComputeRun, sources: Sources): ReadonlyMap<string, number> => {
  const key = JSON.stringify(run)
  const known = frame.runs.get(key)
  if (known !== undefined) return known
  const program = sources.programs.get(run.name)
  const stage = program?.definition.compute
  if (program === undefined || stage === undefined) {
    throw sources.problem(`No compute program is registered as ${run.name}: make it with Space.compute`)
  }
  const fail = (message: string) => sources.problem(run.name + ": " + message)
  const written = new Map<string, number>()
  if (run.count === 0) {
    for (const { name } of stage.outputs) written.set(name, columnFor(frame, none))
    frame.runs.set(key, written)
    return written
  }
  const attributes = (program.definition.attributes ?? []).map(({ name, size }) => {
    const column = run.attributes[name]?.column
    if (column === undefined) throw fail("Missing attribute " + name)
    if (typeof column === "string") return heldColumn(frame, column, run.count * size, sources)
    if (column.run.count !== run.count) {
      throw fail(`attribute ${name} has ${column.run.count} elements, not ${run.count}`)
    }
    return computedColumn(frame, column, sources)
  })
  const outputs = stage.outputs.map(({ name, size }) => {
    const index = columnFor(frame, room(run.count * size))
    written.set(name, index)
    return index
  })
  const bounds = stage.outputs.map(({ name, size }) => packedLimits(run.bounds[name], name, size, fail))
  const data = dataCalls(frame, program.definition.inputs, run.data, { ...sources, problem: fail })
  frame.computes.push({
    program: program.index,
    params: uniforms(program.definition.params, run.params, fail),
    count: run.count,
    attributes,
    outputs,
    bounds,
    data: data.calls,
    pictures: data.pictures,
  })
  frame.runs.set(key, written)
  return written
}

/** The array a held column names, whatever its length. */
const heldTable = (frame: Work, key: string, { buffers, problem }: Sources) => {
  const held = buffers?.get(key)
  if (held === undefined || held.data.length === 0) {
    throw problem(`The source holds no array named "${key}": give arrays in a Space view`)
  }
  return columnFor(frame, held.data)
}

/**
 * The column a field of a simulation's state is read into at the run's moment, once a frame for
 * the same run and moment. A field no one reads gets no column. The run's key names it by
 * everything but the moment and its length, so every moment of it shares what the GPU kept.
 */
const simulationColumn = (frame: Work, column: ComputedColumn, sources: Sources) => {
  const { run } = column
  const read = run.simulation
  const program = sources.programs.get(run.name)
  const stage = program?.definition.simulation
  if (read === undefined || program === undefined || stage === undefined) {
    throw sources.problem(`No simulation is registered as ${run.name}: make it with Space.simulation`)
  }
  const fail = (message: string) => sources.problem(run.name + ": " + message)
  const field = stage.state.findIndex(({ name }) => name === column.output)
  const size = stage.state[field]?.size
  if (size === undefined) throw fail(`no state field named ${column.output}`)
  if (run.count === 0) return columnFor(frame, none)
  const key = JSON.stringify(run)
  let index = frame.runs.get(key)?.get("call")
  if (index === undefined) {
    const attributes = (program.definition.attributes ?? []).map(({ name, size: width }) => {
      const given = run.attributes[name]?.column
      if (typeof given !== "string") throw fail("Missing attribute " + name)
      return heldColumn(frame, given, run.count * width, sources)
    })
    const data = dataCalls(frame, program.definition.inputs, run.data, { ...sources, problem: fail })
    index = frame.simulations.length
    frame.simulations.push({
      key: JSON.stringify({
        count: run.count,
        rate: read.rate,
        params: read.params,
        attributes: run.attributes,
        data: run.data,
      }),
      program: program.index,
      count: run.count,
      rate: read.rate,
      steps: read.steps,
      step: read.step,
      toward: read.toward,
      params: heldTable(frame, read.params, sources),
      attributes,
      outputs: stage.state.map(() => -1),
      bounds: stage.state.map(({ name, size }) => packedLimits(run.bounds[name], name, size, fail)),
      data: data.calls,
    })
    frame.runs.set(key, new Map([["call", index]]))
  }
  const call = frame.simulations[index]
  if (call === undefined) throw fail("lost its call")
  const known = call.outputs[field] ?? -1
  if (known >= 0) return known
  const into = columnFor(frame, room(run.count * size))
  call.outputs[field] = into
  return into
}

/** The column one output of a run writes in the frame. */
export const computedColumn = (frame: Work, column: ComputedColumn, sources: Sources): number => {
  if (column.run.simulation !== undefined) return simulationColumn(frame, column, sources)
  const index = runOf(frame, column.run, sources).get(column.output)
  if (index === undefined) throw sources.problem(`${column.run.name} has no output named ${column.output}`)
  return index
}

type Columns = Exclude<Extract<Shape, { readonly kind: "points" }>["data"], string>
const lanes = [
  ["colors", 3],
  ["diameters", 1],
  ["opacities", 1],
] as const

export const scalarColumn = (
  frame: Work,
  cells: readonly [number, number, number],
  data: string | ComputedColumn,
  sources: Sources,
  usage: string,
) => {
  const samples = cells[0] * cells[1] * cells[2]
  if (typeof data !== "string" && (data.run.count !== samples || data.run.outputs[data.output] !== 1)) {
    throw sources.problem(`${usage} needs one scalar per sample, ${samples} in all. Check ${labelOf(data)}`)
  }
  return typeof data === "string" ? heldColumn(frame, data, samples, sources) : computedColumn(frame, data, sources)
}

/** One extraction per scalar column, grid and cut across all views and placements. */
export const surfaceMesh = (
  frame: Work,
  template: number,
  shape: Extract<Shape, { kind: "isosurface" }>,
  sources: Sources,
) => {
  const { cells, data, low, high, level, at, inside } = shape
  const column = scalarColumn(frame, cells, data, sources, "Space.isosurface")
  const job = { template, column, cells, low, high, level, centers: at === "centers", above: inside === "above" }
  const key = JSON.stringify(job)
  const known = frame.isosurfaces.get(key)
  if (known) return known.index
  // Nonnegative indices address the stage. Negative ones address this exposure's meshes.
  const index = -1 - frame.isosurfaces.size
  frame.isosurfaces.set(key, { index, job })
  return index
}

/** The column a cloud's points are packed into on the GPU, once a frame for the same columns. */
export const packedColumn = (frame: Work, label: string, count: number, columns: Columns, sources: Sources) => {
  const key = JSON.stringify(columns)
  const known = frame.runs.get(key)?.get("points")
  if (known !== undefined) return known
  const columnOf = (column: string | ComputedColumn, size: number) => {
    if (typeof column === "string") return heldColumn(frame, column, count * size, sources)
    if (column.run.count !== count) {
      throw sources.problem(
        `${label}: ${column.run.name}.${column.output} has ${column.run.count} elements for ${count} points`,
      )
    }
    return computedColumn(frame, column, sources)
  }
  const positions = columnOf(columns.positions, 3)
  const [colors = -1, diameters = -1, opacities = -1] = lanes.map(([lane, size]) => {
    const column = columns[lane]
    return column === undefined ? -1 : columnOf(column, size)
  })
  const into = columnFor(frame, room(count * 8))
  frame.packs.push({ label, count, positions, colors, diameters, opacities, into })
  frame.runs.set(key, new Map([["points", into]]))
  return into
}

/** Floats a copy's row takes on the GPU: an instance without its header. */
export const copyRowFloats = INSTANCE_FLOATS - INSTANCE_HEADER

/**
 * The copies from `run.first` on, `run.count` of them, placed on the GPU from columns, `rows`
 * instance rows each, within the batch's matrix `outer`: the index of the frame's copies the rows
 * name. The GPU writes their rows into a column of its own, `rows` times as many as copies.
 */
/**
 * The levels of detail among copies placed on the GPU, as copies.wgsl's `choosing` reads them: the
 * views that choose, each h.detail in a copy (its matrix in the copy, its levels' picture heights
 * and how many), and each template row's details and levels, outermost first.
 */
export interface CopyLevels {
  readonly views: ReadonlyArray<M.View>
  readonly details: ReadonlyArray<{ readonly matrix: M.Affine; readonly heights: ReadonlyArray<number> }>
  readonly conditions: ReadonlyArray<ReadonlyArray<readonly [detail: number, level: number]>>
}

// Laid out as copies.wgsl's `choice` reads them, a vec4 a slot: each view, each detail, each row,
// then the entries the details and rows point at.
const levelsOf = ({ views, details, conditions }: CopyLevels) => {
  const entries: Array<number> = []
  const enter = (values: ReadonlyArray<readonly [number, number?]>) => {
    const first = entries.length / 4
    for (const [x, y = 0] of values) entries.push(x, y, 0, 0)
    return first
  }
  return {
    views: views.flatMap((view) => [...view.eye, view.perspective ? 1 : 0, ...view.forward, view.scale, ...view.up, 0]),
    details: details.flatMap(({ matrix, heights }) => [
      ...matrix,
      heights.length,
      enter(heights.map((height) => [height])),
      0,
      0,
    ]),
    rows: conditions.flatMap((held) => [held.length, enter(held), 0, 0]),
    entries,
  }
}

export const placedCopies = (
  frame: Work,
  label: string,
  copies: Copies,
  run: { readonly first: number; readonly count: number },
  rows: number,
  outer: ReadonlyArray<number>,
  sources: Sources,
  levels?: CopyLevels,
) => {
  const columnOf = (column: string | ComputedColumn, size: number) => {
    if (typeof column === "string") return heldColumn(frame, column, copies.count * size, sources)
    if (column.run.count !== copies.count) {
      throw sources.problem(
        `${label}: ${column.run.name}.${column.output} has ${column.run.count} elements for ${copies.count} copies`,
      )
    }
    return computedColumn(frame, column, sources)
  }
  const optional = (column: string | ComputedColumn | undefined, size: number) =>
    column === undefined ? -1 : columnOf(column, size)
  frame.copies.push({
    label,
    first: run.first,
    count: run.count,
    rows,
    outer: [...outer],
    positions: columnOf(copies.positions, 3),
    rotations: optional(copies.rotations, 3),
    scales: optional(copies.scales, copies.scaleSize),
    scaleSize: copies.scaleSize,
    tints: optional(copies.tints, 3),
    // With levels, a run of every row for each view: the rows a view drew, the rest unwritten.
    into: columnFor(frame, room(run.count * rows * copyRowFloats * (levels?.views.length ?? 1))),
    levels: levels === undefined ? null : levelsOf(levels),
  })
  return frame.copies.length - 1
}

/** The frame's columns as the renderer takes them: numbers to upload, or nothing for room the GPU writes. */
export const columnsOf = (frame: Pick<Work, "attributes">) =>
  Array.from(frame.attributes.keys(), (key) =>
    isWritten(key) ? new Float32Array(0) : isFloats(key) ? key : Float32Array.from(key),
  )

/** A compute output as inspection names it: `Swirl.position`. */
export const labelOf = (column: ComputedColumn) => column.run.name + "." + column.output

/** The runs a world's columns come from, each once, a run after the runs it reads. */
export const summaries = () => {
  const seen = new Set<string>()
  const list: Array<ComputeSummary> = []
  const visit = (run: ComputeRun) => {
    const key = JSON.stringify(run)
    if (seen.has(key)) return
    seen.add(key)
    for (const { column } of Object.values(run.attributes)) if (typeof column !== "string") visit(column.run)
    const lists: Array<{ name: string; count: number; from: string }> = []
    for (const [name, input] of Object.entries(run.data)) {
      if (input.kind === "list") {
        lists.push({
          name,
          count: input.count,
          from: typeof input.values === "string" ? "array" : labelOf(input.values),
        })
      }
      if (input.kind === "picture") continue
      for (const { values } of input.kind === "grids" ? input.grids : [input]) {
        if (typeof values !== "string") visit(values.run)
      }
    }
    const bytes = (size: number) => run.count * size * Float32Array.BYTES_PER_ELEMENT
    const stepped = run.simulation
    list.push({
      program: run.name,
      count: run.count,
      params: run.params,
      ...(lists.length > 0 && { lists }),
      ...(stepped === undefined
        ? {}
        : {
            simulation: {
              rate: stepped.rate,
              steps: stepped.steps,
              step: stepped.step,
              toward: stepped.toward,
              ...(stepped.graph && { graph: stepped.graph }),
              ...(stepped.distanceFields && { distanceFields: stepped.distanceFields }),
              stateBytes: run.count * Object.values(run.outputs).reduce<number>((sum, size) => sum + size, 0) * 4,
            },
          }),
      attributes: Object.entries(run.attributes).map(([name, { size, column }]) =>
        typeof column === "string"
          ? { name, from: "array", bytes: bytes(size) }
          : { name, from: labelOf(column), bytes: 0 },
      ),
      outputs: Object.entries(run.outputs).map(([name, size]) => {
        const bounds = run.bounds[name]
        return { name, size, bytes: bytes(size), ...(bounds === undefined ? {} : { bounds }) }
      }),
    })
  }
  return { add: (column: ComputedColumn) => visit(column.run), list }
}
