import type { Definition } from "@corte/core/internal/space-engine"
import type { Uniform } from "@corte/core/Pixels"
import { gridBins, transferSource } from "./step-transfer.ts"
import { spatialReads, spatialSource, type SpatialIndex } from "./step-neighbors.ts"
import { checkLimits } from "./engine/computes.ts"
import { type Call, type Column, type Population, fail } from "./step.ts"
import { type Code, Declaration, mapHoles, type HolePiece, isCode, isDeclaration, isRead, wgsl } from "./wgsl.ts"

type Graph = NonNullable<NonNullable<Definition["simulation"]>["graph"]>
type Plan = {
  readonly calls: ReadonlyArray<Call>
  readonly results: ReadonlyMap<Column, string>
  readonly update: Code<unknown>
}
type Slot = { readonly offset: number; readonly width: number; readonly until: number }

// Allocate contiguous floats per output. Fixed populations use absolute offsets,
// the simulation population uses offsets in multiples of filmHeader.count.
const allocate = (
  { calls, results }: Plan,
  searches: ReadonlyArray<ReadonlyMap<string, SpatialIndex>>,
  bins: ReturnType<typeof gridBins>,
) => {
  const last = new Map<Call, Map<string, number>>()
  const use = (column: Column, index: number) => {
    if (column.from.kind !== "call") return
    const { call } = column.from
    const readers = last.get(call) ?? new Map<string, number>()
    readers.set(column.key, index)
    last.set(call, readers)
  }
  calls.forEach((call, i) => call.reads.forEach((column) => use(column, i)))
  results.forEach((_, column) => use(column, calls.length))
  const slots = new Map<Call, Map<string, Slot>>()
  const layout = (dynamic: boolean) => {
    let high = 0
    let live: Array<Slot> = []
    calls.forEach((call, i) => {
      live = live.filter((slot) => slot.until >= i)
      const reserve = (size: number, until: number, population = call.count) => {
        const width = size * (population === "state" ? 1 : population)
        let offset = 0
        for (const slot of live) {
          if (offset + width <= slot.offset) break
          offset = slot.offset + slot.width
        }
        const slot = { offset, width, until }
        live.push(slot)
        live.sort((a, b) => a.offset - b.offset)
        high = Math.max(high, offset + width)
        return slot
      }
      if (call.kind === "toGrid") {
        const table = bins.get(call)
        if (table?.first === i) {
          if (!dynamic) table.heads = reserve(1, table.until).offset
          const particles = call.lattice.position.count
          if ((particles === "state") === dynamic) table.links = reserve(1, table.until, particles).offset
        }
      }
      if ((call.count === "state") !== dynamic) return
      for (const table of new Set(searches[i]?.values())) {
        if (table.first === i) table.offset = reserve(2, table.until).offset
      }
      const outputs = new Map<string, Slot>()
      for (const { name, size } of call.program.outputs) {
        const until = last.get(call)?.get(name)
        if (until !== undefined) outputs.set(name, reserve(size, until))
      }
      slots.set(call, outputs)
    })
    return high
  }
  const fixed = layout(false)
  const stride = layout(true)
  const address = (call: Call, key: string, index: string, size: number) => {
    const slot = slots.get(call)?.get(key)
    if (!slot) return undefined
    const first = call.count === "state" ? `${fixed}u + ${slot.offset}u * filmHeader.count` : `${slot.offset}u`
    return `${first} + ${index} * ${size}u`
  }
  return { fixed, stride, address }
}

const ty = (size: number) => (size === 1 ? "f32" : `vec${size}f`)
const parts = (size: number, f: (i: number) => string) => Array.from({ length: size }, (_, i) => f(i))
const countOf = (count: Population) => (count === "state" ? "filmHeader.count" : `${count}u`)
const label = (i: number, key: string) => `filmArg${i}_${key}`
const fields = (entries: ReadonlyArray<{ readonly name: string; readonly size: number }>) =>
  entries.map(({ name, size }) => `${name}: ${ty(size)},`).join(" ") || "unused: f32,"

// Substitute interpolated list and neighborhood reads, including those inside shared helpers.
// Leave unrelated declarations intact so the linker shares them across calls.
const bindReads = (
  code: Code<unknown>,
  reads: ReadonlyMap<string, Column>,
  prefix: string,
  searches: ReadonlyMap<string, SpatialIndex>,
) => {
  const cursors = new Map<HolePiece, string>()
  const bound = new Map<Declaration<unknown>, Declaration<unknown>>()
  const piece = (v: HolePiece): HolePiece => {
    if (isRead(v) && v.input.kind === "list" && reads.has(v.input.name)) return `${prefix}${v.fn}_${v.input.name}`
    if (isRead(v) && v.input.kind === "neighbors") {
      const table = searches.get(v.input.name)
      if (!table) return fail(v.input.name, "bind the neighborhood to a position column")
      if (v.fn !== "cursor") return `filmSpatial${table.pass}_${v.fn}`
      const name = cursors.get(v) ?? `${prefix}cursor${cursors.size}`
      cursors.set(v, name)
      return name
    }
    if (isCode(v)) return mapHoles(v, piece)
    if (!isDeclaration(v)) return v
    const known = bound.get(v)
    if (known) return known
    const next = mapHoles(v.code, piece)
    const declaration = next === v.code ? v : new Declaration(v.name, next, v.issue)
    bound.set(v, declaration)
    return declaration
  }
  return mapHoles(code, piece)
}

export const prepare = (plan: Plan) => {
  const { calls, results, update } = plan
  const bins = gridBins(calls)
  const { reads, indexed: neighbors } = spatialReads(calls)
  const indexed = neighbors || bins.size > 0
  const { fixed, stride, address } = allocate(plan, reads, bins)
  const load = (at: string) => (indexed ? `filmScratchLoad(${at})` : `filmB[${at}]`)
  const store = (at: string, v: string) => (indexed ? `filmScratchStore(${at}, ${v});` : `filmB[${at}] = ${v};`)
  const checks: Array<string> = []
  const params: Array<readonly [string, string]> = []
  const blocks: Record<string, Code<unknown>> = {}
  const read = (column: Column, index: string) => {
    const { from, key, size } = column
    if (from.kind === "state") return `filmLoadA(${index}).${key}`
    if (from.kind === "attributes") return `filmAttributesAt(${index}).${key}`
    const at = address(from.call, key, index, size)
    if (!at) return fail(key, "missing a temporary column")
    return `${ty(size)}(${parts(size, (k) => load(`${at} + ${k}u`)).join(", ")})`
  }
  const sources: Array<{
    prefix: string
    name: string
    count: Population
    dependencies: ReadonlyArray<number>
    body: (block: string) => string
    neighbors?: Graph["passes"][number]["neighbors"]
    transfer?: Graph["passes"][number]["transfer"]
  }> = []
  const passes = new Map<Call, number>()
  const dependency = (call: Call) => passes.get(call) ?? fail(call.program.name, "missing a step dependency")
  calls.forEach((call, i) => {
    const prefix = `filmNode${i}_`
    const searches = reads[i] ?? new Map<string, SpatialIndex>()
    for (const table of new Set(searches.values())) {
      if (table.first !== i) continue
      table.pass = sources.length + 1
      const { position: column, offset } = table
      const start = column.count === "state" ? `${fixed}u + ${offset}u * filmHeader.count` : `${offset}u`
      const { clear, build } = spatialSource(table, start, countOf(column.count), read(column, "index"))
      const dependencies = [table.pass - 1]
      if (column.from.kind === "call") dependencies.push(dependency(column.from.call))
      sources.push(
        { name: "Clear cells", prefix, count: call.count, body: () => clear, dependencies: [] },
        { name: "Index positions", prefix, count: call.count, body: () => build, dependencies },
      )
    }
    const exchange =
      call.kind === "compute"
        ? undefined
        : transferSource(call, bins.get(call), {
            read,
            countOf,
            fixed,
            dependency,
            issue: (axis) =>
              checks.push(
                `${call.program.name} needs one cell of margin on ${axis}. Enlarge the grid or keep particles one cell inside its bounds`,
              ) - 1,
            add: ({ name, count, dependencies, wgsl }) => {
              const pass = sources.length
              sources.push({
                name,
                count,
                dependencies,
                prefix,
                body: () => `fn filmCall${pass}(index:u32,count:u32) {
  ${wgsl}
}`,
              })
              return pass
            },
          })
    const pass = sources.length
    passes.set(call, pass)
    const where = `${call.program.name} #${pass + 1}`
    const issue = (reason: string) => `filmStepIssue(${checks.push(`${where} ${reason}`) - 1}u);`
    const stores: Array<string> = []
    for (const { name: key, size } of call.program.outputs) {
      const at = address(call, key, "index", size)
      const v = (k: number) => (size === 1 ? `out.${key}` : `out.${key}[${k}]`)
      stores.push(
        `if (${parts(size, (k) => `filmNotFinite(${v(k)})`).join(" || ")}) { ${issue(`wrote a non-finite ${key}`)} }`,
      )
      if (call.kind === "compute" && call.program.bounded.some((o) => o.name === key)) {
        const low = `${prefix}low_${key}`,
          high = `${prefix}high_${key}`
        params.push([low, ty(size)], [high, ty(size)])
        const outside = `(out.${key} < values.${low}) | (out.${key} > values.${high})`
        stores.push(
          `if (${size === 1 ? outside : `any(${outside})`}) { ${issue(`wrote ${key} outside its declared bounds`)} }`,
        )
      }
      if (at) stores.push(...parts(size, (k) => store(`${at} + ${k}u`, v(k))))
    }
    const element = i === 0 ? "struct FilmElement { index: u32, count: u32 }" : ""
    if (call.kind !== "compute") {
      if (!exchange) return fail(call.program.name, "missing transfer pass")
      blocks[prefix] = call.program.code
      const body = (block: string) => `
${element}
struct ${prefix}Outputs { ${fields(call.program.outputs)} }
fn filmCall${pass}(index:u32,count:u32) {
  var out: ${prefix}Outputs;
  ${exchange.body(block)}
  ${stores.join("\n  ")}
}`
      const { cells, low, high, width } = call.lattice
      sources.push({
        prefix,
        body,
        name: call.program.name,
        count: call.count,
        dependencies: exchange.dependencies,
        transfer: { direction: call.kind, kernel: "quadratic", cells, low, high, cellSize: width },
      })
      return
    }
    const { program } = call
    const declarations: Array<string> = []
    const assignments: Array<string> = []
    const dependencies = new Set<number>()
    for (const [key, column] of call.reads) {
      const table = searches.get(key)
      if (table) {
        dependencies.add(table.pass)
        assignments.push(`filmSpatial${table.pass}_self = index;`)
        continue
      }
      if (column.from.kind === "call") dependencies.add(dependency(column.from.call))
      if (program.attributes.some((a) => a.name === key)) {
        assignments.push(`a.${key} = ${read(column, "index")};`)
      } else {
        const count = countOf(column.count)
        declarations.push(`fn ${prefix}count_${key}() -> u32 { return ${count}; }
fn ${prefix}load_${key}(index:u32) -> ${ty(column.size)} {
  if (index >= ${count}) { ${issue(`read ${key} past its end. Read below its count`)} return ${ty(column.size)}(0.0); }
  return ${read(column, "index")};
}`)
      }
    }
    blocks[prefix] = bindReads(program.code, call.reads, prefix, searches)
    for (const [key, type] of call.params) {
      params.push([label(i, key), type])
      assignments.push(`p.${key} = values.${label(i, key)};`)
    }
    const body = (block: string) => `
${element}
${declarations.join("\n")}
struct ${prefix}Attributes { ${fields(program.attributes)} }
struct ${prefix}Outputs { ${fields(program.outputs)} }
struct ${prefix}Params { ${call.params.map(([key, type]) => `${key}: ${type},`).join(" ") || "unused: f32,"} }
fn ${prefix}compute(input: FilmElement, params: ${prefix}Params, attributes: ${prefix}Attributes) -> ${prefix}Outputs {
  var output: ${prefix}Outputs;
${block}
  return output;
}
fn filmCall${pass}(index:u32, count:u32) {
  let values = filmParamsAt(filmStepNow);
  var p: ${prefix}Params;
  var a: ${prefix}Attributes;
  ${assignments.join("\n  ")}
  let out = ${prefix}compute(FilmElement(index,count),p,a);
  ${stores.join("\n  ")}
}`
    const neighbors = Array.from(searches, ([name, { position, radius, pass }]) => ({
      name,
      radius,
      indexPass: pass,
      column: position.key,
      source: position.from.kind === "call" ? dependency(position.from.call) : position.from.kind,
    }))
    sources.push({
      prefix,
      body,
      dependencies: [...dependencies],
      name: program.name,
      count: call.count,
      ...(neighbors.length ? { neighbors } : {}),
    })
  })
  const graph = (written: Readonly<Record<string, string>>): Graph => ({
    fixed,
    stride,
    checks,
    ...(indexed ? { indexed } : {}),
    passes: sources.map(({ prefix, name, count, dependencies, body, neighbors, transfer }) => ({
      ...(transfer ? { transfer } : {}),
      ...(neighbors ? { neighbors } : {}),
      name,
      dependencies,
      ...(count === "state" ? {} : { count }),
      wgsl: body(written[prefix] ?? ""),
    })),
  })
  const loads = Array.from(results, ([column, local]) => `let ${local} = ${read(column, "input.index")};`)
  blocks["update"] = wgsl`${loads}
${update}`
  const values = (args: Readonly<Record<string, Uniform>>, step: number, count: number, rate: number) => {
    const result: Record<string, Uniform> = {}
    calls.forEach((call, i) => {
      if (call.kind !== "compute") return
      const made = call.values(args, { step, count, time: step / rate, deltaTime: 1 / rate }, i + 1)
      for (const [key, value] of Object.entries(made)) result[label(i, key)] = value
      if (!call.program.bounded.length) return
      for (const [key, box] of Object.entries(call.program.bounds(made))) {
        const vector = (values: ReadonlyArray<number>): Uniform => {
          const [a = 0, b = 0, c = 0, d = 0] = values
          switch (values.length) {
            case 1:
              return a
            case 2:
              return [a, b]
            case 3:
              return [a, b, c]
            default:
              return [a, b, c, d]
          }
        }
        const { low, high } = checkLimits(box)
        result[`filmNode${i}_low_${key}`] = vector(low)
        result[`filmNode${i}_high_${key}`] = vector(high)
      }
    })
    return result
  }
  return {
    blocks,
    graph: calls.length ? graph : undefined,
    params,
    values,
    moving: calls.some((call) => call.kind === "compute" && call.moving),
  }
}
