import * as Arr from "effect/Array"
import type { Definition } from "@corte/core/internal/space-engine"
import type { Uniform } from "@corte/core/Pixels"
import { type Call, type Column, type Population, fail } from "./step.ts"
import { Code, Declaration, type Hole, type HolePiece, isCode, isDeclaration, isRead } from "./wgsl.ts"

type Graph = NonNullable<NonNullable<Definition["simulation"]>["graph"]>
type Plan = { readonly calls: ReadonlyArray<Call>; readonly next: Readonly<Record<string, Column>> }
type Slot = { readonly offset: number; readonly width: number; readonly until: number }

// Allocate contiguous floats per output. Fixed populations use absolute offsets,
// the simulation population uses offsets in multiples of filmHeader.count.
const allocate = ({ calls, next }: Plan) => {
  const last = new Map<Call, Map<string, number>>()
  const use = (column: Column, index: number) => {
    if (column.from.kind !== "call") return
    const { call } = column.from
    const readers = last.get(call) ?? new Map<string, number>()
    readers.set(column.key, index)
    last.set(call, readers)
  }
  calls.forEach((call, i) => call.reads.forEach((column) => use(column, i)))
  Object.values(next).forEach((column) => use(column, calls.length))
  const slots = new Map<Call, Map<string, Slot>>()
  const layout = (dynamic: boolean) => {
    let high = 0
    let live: Array<Slot> = []
    calls.forEach((call, i) => {
      if ((call.count === "state") !== dynamic) return
      live = live.filter((slot) => slot.until >= i)
      const outputs = new Map<string, Slot>()
      for (const { name, size } of call.program.outputs) {
        const until = last.get(call)?.get(name)
        if (until === undefined) continue
        const width = size * (call.count === "state" ? 1 : call.count)
        let offset = 0
        for (const slot of live) {
          if (offset + width <= slot.offset) break
          offset = slot.offset + slot.width
        }
        const slot = { offset, width, until }
        live.push(slot)
        live.sort((a, b) => a.offset - b.offset)
        high = Math.max(high, offset + width)
        outputs.set(name, slot)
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

// Substitute only interpolated list reads, including those inside shared helpers.
// Leave unrelated declarations intact so the linker shares them across calls.
const many = (hole: Hole): hole is ReadonlyArray<HolePiece> => Arr.isArray(hole)
const bindLists = (code: Code<unknown>, reads: ReadonlyMap<string, Column>, prefix: string) => {
  const bound = new Map<Declaration<unknown>, Declaration<unknown>>()
  const piece = (v: HolePiece): HolePiece => {
    if (isRead(v) && v.input.kind === "list" && reads.has(v.input.name)) return `${prefix}${v.fn}_${v.input.name}`
    if (isCode(v)) return block(v)
    if (!isDeclaration(v)) return v
    const known = bound.get(v)
    if (known) return known
    const next = block(v.code)
    const declaration = next === v.code ? v : new Declaration(v.name, next, v.issue)
    bound.set(v, declaration)
    return declaration
  }
  const block = (value: Code<unknown>): Code<unknown> => {
    const holes = value.holes.map((hole) => (many(hole) ? hole.map(piece) : piece(hole)))
    return holes.every((hole, i) => hole === value.holes[i]) ? value : new Code(value.strings, holes)
  }
  return block(code)
}

export const prepare = (plan: Plan) => {
  const { calls, next } = plan
  const { fixed, stride, address } = allocate(plan)
  const checks: Array<string> = []
  const params: Array<readonly [string, string]> = []
  const blocks: Record<string, Code<unknown>> = {}
  const read = (column: Column, index: string) => {
    const { from, key, size } = column
    if (from.kind === "state") return `filmLoadA(${index}).${key}`
    if (from.kind === "attributes") return `filmAttributesAt(${index}).${key}`
    const at = address(from.call, key, index, size)
    if (!at) return fail(key, "missing a temporary column")
    return `${ty(size)}(${parts(size, (k) => `filmB[${at} + ${k}u]`).join(", ")})`
  }
  const sources = calls.map((call, i) => {
    const { program } = call
    const prefix = `filmNode${i}_`
    const where = `${program.name} #${i + 1}`
    const issue = (reason: string) => `filmStepIssue(${checks.push(`${where} ${reason}`) - 1}u);`
    const declarations: Array<string> = []
    const assignments: Array<string> = []
    const dependencies = new Set<number>()
    for (const [key, column] of call.reads) {
      if (column.from.kind === "call") dependencies.add(calls.indexOf(column.from.call))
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
    blocks[prefix] = bindLists(program.code, call.reads, prefix)
    for (const [key, type] of call.params) {
      params.push([label(i, key), type])
      assignments.push(`p.${key} = values.${label(i, key)};`)
    }
    const stores: Array<string> = []
    for (const { name: key, size } of program.outputs) {
      const at = address(call, key, "index", size)
      const v = (k: number) => (size === 1 ? `out.${key}` : `out.${key}[${k}]`)
      stores.push(
        `if (${parts(size, (k) => `filmNotFinite(${v(k)})`).join(" || ")}) { ${issue(`wrote a non-finite ${key}`)} }`,
      )
      if (program.bounded.some((o) => o.name === key)) {
        const low = `${prefix}low_${key}`,
          high = `${prefix}high_${key}`
        params.push([low, ty(size)], [high, ty(size)])
        const outside = `(out.${key} < values.${low}) | (out.${key} > values.${high})`
        stores.push(
          `if (${size === 1 ? outside : `any(${outside})`}) { ${issue(`wrote ${key} outside its declared bounds`)} }`,
        )
      }
      if (at) stores.push(...parts(size, (k) => `filmB[${at} + ${k}u] = ${v(k)};`))
    }
    const body = (block: string) => `
${i === 0 ? "struct FilmElement { index: u32, count: u32 }" : ""}
${declarations.join("\n")}
struct ${prefix}Attributes { ${fields(program.attributes)} }
struct ${prefix}Outputs { ${fields(program.outputs)} }
struct ${prefix}Params { ${call.params.map(([key, type]) => `${key}: ${type},`).join(" ") || "unused: f32,"} }
fn ${prefix}compute(input: FilmElement, params: ${prefix}Params, attributes: ${prefix}Attributes) -> ${prefix}Outputs {
  var output: ${prefix}Outputs;
${block}
  return output;
}
fn filmCall${i}(index:u32, count:u32) {
  let values = filmParamsAt(filmStepNow);
  var p: ${prefix}Params;
  var a: ${prefix}Attributes;
  ${assignments.join("\n  ")}
  let out = ${prefix}compute(FilmElement(index,count),p,a);
  ${stores.join("\n  ")}
}`
    return { prefix, body, dependencies: [...dependencies], name: program.name, count: call.count }
  })
  const graph = (written: Readonly<Record<string, string>>): Graph => ({
    fixed,
    stride,
    checks,
    passes: sources.map(({ prefix, name, count, dependencies, body }) => ({
      name,
      dependencies,
      ...(count === "state" ? {} : { count }),
      wgsl: body(written[prefix] ?? ""),
    })),
  })
  const update = Object.entries(next)
    .map(([key, column]) => `output.${key} = ${read(column, "input.index")};`)
    .join("\n")
  const values = (args: Readonly<Record<string, Uniform>>, step: number, count: number, rate: number) => {
    const result: Record<string, Uniform> = {}
    calls.forEach((call, i) => {
      const made = call.values(args, { step, count, time: step / rate, seconds: 1 / rate }, i + 1)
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
        result[`filmNode${i}_low_${key}`] = vector(box.low)
        result[`filmNode${i}_high_${key}`] = vector(box.high)
      }
    })
    return result
  }
  return { blocks, graph, params, update, values, moving: calls.some((call) => call.moving) }
}
