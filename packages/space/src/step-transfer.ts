import type { Call, Column, Population } from "./step.ts"
import type { Lattice, TransferCall } from "./transfer.ts"
import { insertRow } from "./step-neighbors.ts"

// A bounded grid can address heads directly. Use the same ordered insertion
// as radius queries, with a head per cell and one successor per particle.
type Bins = { readonly first: number; until: number; heads: number; links: number; pass: number }
export const gridBins = (calls: ReadonlyArray<Call>) => {
  const byPosition = new Map<Column, Map<string, Bins>>()
  const bins = new Map<TransferCall, Bins>()
  calls.forEach((call, i) => {
    if (call.kind !== "toGrid") return
    const { position, key } = call.lattice
    const layouts = byPosition.get(position) ?? new Map<string, Bins>()
    byPosition.set(position, layouts)
    const table = layouts.get(key) ?? { first: i, until: i, heads: 0, links: 0, pass: 0 }
    table.until = i
    layouts.set(key, table)
    bins.set(call, table)
  })
  return bins
}

const vec = (v: ReadonlyArray<number>) => `vec3f(${v.map((n) => `${n}f`).join(", ")})`
const shape = ({ cells, low, width }: Lattice) => `
  let dims = vec3i(${cells.join(", ")});
  let low = ${vec(low)};
  let width = ${vec(width)};`
const check = (issue: (axis: string) => number) =>
  ["x", "y", "z"]
    .map(
      (axis) => `
  if (!(u.${axis} >= 1.0 && u.${axis} < f32(dims.${axis} - 1))) {
    filmRowIssue(${issue(axis)}u, index);
    return;
  }`,
    )
    .join("")
const linear = (cell: string) => `u32(${cell}.x + dims.x * (${cell}.y + dims.y * ${cell}.z))`

type Pass = {
  readonly name: string
  readonly count: Population
  readonly dependencies: ReadonlyArray<number>
  readonly wgsl: string
}
type Context = {
  readonly fixed: number
  readonly countOf: (count: Population) => string
  readonly read: (column: Column, index: string) => string
  readonly dependency: (call: Call) => number
  readonly issue: (axis: string) => number
  readonly add: (pass: Pass) => number
}

export const transferSource = (call: TransferCall, bins: Bins | undefined, ctx: Context) => {
  const { lattice, reads } = call
  const { position, count } = lattice
  const total = ctx.countOf(position.count)
  const toGrid = call.kind === "toGrid"
  const dependencies = new Set<number>()
  const loads: Array<string> = []
  for (const [key, column] of reads) {
    if (column.from.kind === "call") dependencies.add(ctx.dependency(column.from.call))
    if (key !== "position") loads.push(`let ${key} = ${ctx.read(column, toGrid ? "filmParticle" : "filmCell")};`)
  }
  const coordinates = (row: string) => `(${ctx.read(position, row)} - low) / width`
  let begin: string
  if (bins) {
    const links = position.count === "state" ? `${ctx.fixed}u + ${bins.links}u * filmHeader.count` : `${bins.links}u`
    const heads = `${bins.heads}u`
    if (bins.pass === 0) {
      const clear = ctx.add({
        name: "Clear transfer cells",
        count,
        dependencies: [],
        wgsl: `atomicStore(&filmB[${heads} + index], ${total});
  for (var row = index; row < ${total}; row += count) {
    atomicStore(&filmB[${links} + row], ${total});
  }`,
      })
      bins.pass = ctx.add({
        name: "Index transfer particles",
        count: position.count,
        dependencies: position.from.kind === "call" ? [clear, ctx.dependency(position.from.call)] : [clear],
        wgsl: `${shape(lattice)}
  let u = ${coordinates("index")};${check(ctx.issue)}
  let home = vec3i(floor(u));
  var slot = ${heads} + ${linear("home")};
${insertRow(links)}`,
      })
    }
    dependencies.add(bins.pass)
    begin = `
  let cell = vec3i(i32(index) % dims.x, i32(index) / dims.x % dims.y, i32(index) / (dims.x * dims.y));
  ${stencil}
    let home = cell - delta;
    if (any(home < vec3i(1)) || any(home >= dims - vec3i(1))) { continue; }
    var link = atomicLoad(&filmB[${heads} + ${linear("home")}]);
    while (link != ${total}) {
      let filmParticle = link;
      link = atomicLoad(&filmB[${links} + filmParticle]);
      let u = ${coordinates("filmParticle")};`
  } else {
    begin = `
  let filmParticle = index;
  let u = ${coordinates("index")};${check(ctx.issue)}
  let home = vec3i(floor(u));
  ${stencil}
    let cell = home + delta;
    let filmCell = ${linear("cell")};
    {`
  }
  // Both directions evaluate the same basis at a pair. delta is always
  // destination cell center minus home cell center, in grid coordinates.
  const body = (block: string) => `${shape(lattice)}${begin}
      let f = fract(u) - vec3f(0.5);
      let side = vec3f(0.5) + vec3f(delta) * f;
      let w = select(0.5 * side * side, vec3f(0.75) - f * f, delta == vec3i(0));
      let filmWeight = w.x * w.y * w.z;
      let filmPairOffset = (vec3f(delta) - f) * width;
      ${loads.join("\n      ")}
      ${block}
    }
  }`
  return { body, dependencies: [...dependencies] }
}

const stencil = `for (var k = 0; k < 27; k++) {
    let delta = vec3i(k % 3, (k / 3) % 3, k / 9) - vec3i(1);`
