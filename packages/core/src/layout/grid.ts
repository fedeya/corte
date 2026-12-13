import type * as Scene from "../scene.ts"
import { alignOf, positioned, share } from "./alignment.ts"
import { fills, missingAxes, supplies, type BoxNode } from "./sizing.ts"
import { gaps, sum, waterLevel } from "./distribution.ts"
import type { Arrangement, LayoutInput, Placed } from "./arrangement.ts"
import type { Diagnostics, Where } from "./diagnostics.ts"

/** The first place after the cursor where all the columns of a cell are free. */
const nextCell = (
  cursor: { readonly row: number; readonly column: number },
  occupiedUntil: ReadonlyArray<number>,
  count: number,
  columns: number,
) => {
  for (let start = cursor.column; start + columns <= count;) {
    let free = start
    while (free < start + columns && (occupiedUntil[free] ?? 0) <= cursor.row) free++
    if (free === start + columns) return { row: cursor.row, column: start }
    start = free + 1
  }
  // A tall cell may occupy entire rows. Jump to the earliest row with a run of free columns.
  let next = { row: Number.POSITIVE_INFINITY, column: 0 }
  for (let start = 0; start + columns <= count; start++) {
    let row = cursor.row + 1
    for (let column = start; column < start + columns && row < next.row; column++) {
      row = Math.max(row, occupiedUntil[column] ?? 0)
    }
    if (row < next.row) next = { row, column: start }
    if (row === cursor.row + 1) break
  }
  return next
}

/** The sum of the sizes before each track. Spacing is added separately for each cell. */
const trackTotals = (sizes: ReadonlyArray<number>) => {
  const totals = [0]
  let total = 0
  for (const size of sizes) {
    total += size
    totals.push(total)
  }
  return totals
}

export const grid = (
  layout: Scene.Grid,
  { space, items, measurements: { lay, measure, byContent }, fail }: LayoutInput,
  { warn, here }: { readonly warn: Diagnostics["warn"]; readonly here: Where },
): Arrangement => {
  const { pad, innerW, innerH, maxW, settle, roomOf } = space
  const placed: Array<Placed> = []
  const { x: gapX, y: gapY } = gaps(layout.gap)
  const across = innerW ?? maxW
  if (across === undefined) {
    fail(
      here,
      "GridWithoutWidth",
      `a grid shares its width between its columns, and it has none: give it a width, or "fill"`,
    )
  }
  const W = across ?? 0
  const { columns } = layout
  const count =
    typeof columns === "number"
      ? columns
      : "min" in columns
        ? Math.max(1, Math.floor((W + gapX) / Math.max(1, columns.min + gapX)))
        : columns.length
  const spec: ReadonlyArray<number | "auto" | "fill"> =
    typeof columns === "number" || "min" in columns ? Array.from({ length: count }, () => "fill" as const) : columns
  const occupiedUntil: Array<number> = []
  let cursor = { row: 0, column: 0 }
  const cells = items.map(({ child, index, where }) => {
    if (positioned(child)) {
      warn(
        where,
        "ignored",
        "a grid places its cells, so this one's at and anchor have no say: remove them, or put it in a group whose children overlap, the default",
      )
    }
    const requested = child.span?.columns ?? 1
    if (requested > count) {
      fail(
        where,
        "GridSpanTooWide",
        `its span takes ${requested} columns and its grid has ${count}: reduce its span or give the grid more columns`,
      )
    }
    const columns = Math.min(requested, count)
    const rows = child.span?.rows ?? 1
    const { column, row } = nextCell(cursor, occupiedUntil, count, columns)
    for (let c = column; c < column + columns; c++) occupiedUntil[c] = row + rows
    cursor = { row, column: column + columns }
    return { child, index, where, column, row, columns, rows }
  })
  // An auto track takes its content. Spanning cells share any unmet width among their auto
  // tracks, shortest spans first. A span crossing a fill track gets that track's flexible room.
  const wants = spec.map(() => 0)
  const sourced = spec.map((track) => track !== "auto")
  if (spec.includes("auto")) {
    for (const { child, where, column, columns } of [...cells].sort((a, b) => a.columns - b.columns)) {
      const tracks = spec.slice(column, column + columns)
      const auto = tracks.flatMap((track, i) => (track === "auto" ? [column + i] : []))
      if (auto.length === 0 || tracks.includes("fill")) continue
      const measured = measure(() =>
        lay(byContent(child, ["width", "height"]), roomOf(undefined, false, undefined, false), where),
      )
      const width = measured.width
      if (supplies(child, measured, "width")) for (const c of auto) sourced[c] = true
      const held = sum(tracks.map((track, i) => (typeof track === "number" ? track : (wants[column + i] ?? 0))))
      const extra = Math.max(0, width - held - gapX * (columns - 1)) / auto.length
      for (const c of auto) wants[c] = (wants[c] ?? 0) + extra
    }
  }
  const fixedSum = sum(spec.map((column) => (typeof column === "number" ? column : 0)))
  const fillCount = spec.filter((column) => column === "fill").length
  const free = Math.max(0, W - gapX * (count - 1) - fixedSum)
  const level = waterLevel(
    spec.flatMap((column, c) => (column === "auto" ? [wants[c] ?? 0] : [])),
    free,
    fillCount,
  )
  const autos = spec.map((column, c) => (column === "auto" ? Math.min(wants[c] ?? 0, level) : 0))
  const left = Math.max(0, free - sum(autos))
  const widths = spec.map((column, c) =>
    typeof column === "number" ? column : column === "auto" ? (autos[c] ?? 0) : left / Math.max(1, fillCount),
  )
  const widthBefore = trackTotals(widths)
  const widthOf = ({ column, columns }: { readonly column: number; readonly columns: number }) =>
    (widthBefore[column + columns] ?? 0) - (widthBefore[column] ?? 0) + gapX * (columns - 1)
  // A cell fills its cell along each axis neither it nor the grid aligns, but for what keeps an
  // aspect of its own (a picture, a path in a viewBox, an `aspect`), which sits at the start, as
  // CSS grid doesn't stretch items with an aspect ratio.
  const keepsAspect = (child: BoxNode) =>
    child.aspect !== undefined ||
    child._tag === "Image" ||
    child._tag === "Video" ||
    (child._tag === "Path" && child.viewBox !== undefined)
  const alignIn = (child: BoxNode) => {
    const align = alignOf(child.align, layout.align)
    return keepsAspect(child) ? { x: align.x ?? "start", y: align.y ?? "start" } : align
  }
  // Rows between cell edges always get the same share of a span's height. Size them together
  // so a tall span only costs work where a cell starts or ends.
  const edges = [...new Set([0, ...cells.flatMap(({ row, rows }) => [row, row + rows])])].sort((a, b) => a - b)
  const edgeIndex = new Map(edges.map((edge, index) => [edge, index]))
  const rowCount = edges.at(-1) ?? 0
  const gapHeight = gapY * Math.max(0, rowCount - 1)
  const evenRow = innerH === undefined ? 0 : Math.max(0, (innerH - gapHeight) / Math.max(1, rowCount))
  const sections = edges
    .slice(1)
    .map((end, i) => ({
      rows: end - (edges[i] ?? 0),
      height: evenRow,
      sourced: innerH !== undefined || space.minHeight !== undefined,
    }))
  if (innerH === undefined) {
    for (const cell of [...cells].sort((a, b) => a.rows - b.rows)) {
      const { child, where, row, rows } = cell
      const covered = sections.slice(edgeIndex.get(row), edgeIndex.get(row + rows))
      const measured = measure(() =>
        lay(
          byContent(child, ["height"]),
          roomOf(widthOf(cell), alignIn(child).x === undefined, undefined, false),
          where,
        ),
      )
      const height = measured.height
      if (supplies(child, measured, "height")) for (const section of covered) section.sourced = true
      const held = sum(covered.map((section) => section.height * section.rows))
      const extra = Math.max(0, height - held - gapY * (rows - 1)) / rows
      for (const section of covered) section.height += extra
    }
    // Its least may make it taller than its rows, so they share the rest.
    const content = sum(sections.map(({ rows, height }) => height * rows)) + gapHeight
    const extra = settle("height", content) - content
    if (extra > 1e-6) for (const section of sections) section.height += extra / rowCount
  }
  const heightBefore = trackTotals(sections.map(({ rows, height }) => height * rows))
  for (const cell of cells) {
    const { child, index, where, row, rows, column } = cell
    const previousHeight = heightBefore[edgeIndex.get(row) ?? 0] ?? 0
    const x = (widthBefore[column] ?? 0) + gapX * column
    const y = previousHeight + gapY * row
    const width = widthOf(cell)
    const height = (heightBefore[edgeIndex.get(row + rows) ?? 0] ?? 0) - previousHeight + gapY * (rows - 1)
    const align = alignIn(child)
    const noWidth = width === 0 && !sourced.slice(column, column + cell.columns).some(Boolean)
    const noHeight =
      height === 0 && !sections.slice(edgeIndex.get(row), edgeIndex.get(row + rows)).some((section) => section.sourced)
    const sized = lay(
      child,
      roomOf(
        width,
        align.x === undefined,
        height,
        align.y === undefined || fills(child, "height"),
        missingAxes(noWidth, noHeight),
      ),
      where,
    )
    placed.push({
      index,
      sized,
      lineAlign: align.x,
      x: pad.left + x + share(align.x) * (width - sized.width),
      y: pad.top + y + share(align.y) * (height - sized.height),
    })
  }
  const inW = settle("width", (widthBefore.at(-1) ?? 0) + gapX * (count - 1))
  const inH = settle("height", (heightBefore.at(-1) ?? 0) + gapHeight)
  return { placed, inW, inH }
}
