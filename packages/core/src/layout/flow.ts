import type * as Scene from "../scene.ts"
import { alongX, alongY, positioned, share } from "./alignment.ts"
import { baselines, type Arrangement, type Child, type LayoutInput, type Placed } from "./arrangement.ts"
import type { Diagnostics } from "./diagnostics.ts"
import { gaps, sum } from "./distribution.ts"
import type { GroupRoom } from "./group-room.ts"
import { lineShares, type Item, type Request } from "./line-shares.ts"
import type { MeasureChildren } from "./measurement.ts"
import { fills, supplies, percent, type Axis, type BoxNode, type Sized } from "./sizing.ts"

type Flow = Scene.Row | Scene.Column
type Reports = Pick<Diagnostics, "warn" | "fail">

/** Work in main and cross coordinates until the parent places the line. */
const axesOf = (layout: Flow, space: GroupRoom) => {
  const { innerW, innerH, maxW, maxH, roomOf } = space
  const row = layout.direction === "row"
  const main: Axis = row ? "width" : "height"
  const cross: Axis = row ? "height" : "width"
  const innerMain = row ? innerW : innerH
  const innerCross = row ? innerH : innerW
  const maxMain = row ? maxW : maxH
  const maxCross = row ? maxH : maxW
  const spacing = gaps(layout.gap)
  const gap = row ? spacing.x : spacing.y
  const lineGap = row ? spacing.y : spacing.x
  const flowRoom = (
    along: number | undefined,
    tightMain: boolean,
    acrossRoom: number | undefined,
    tightCross: boolean,
    missingCross = false,
  ) =>
    row
      ? roomOf(along, tightMain, acrossRoom, tightCross, missingCross ? "height" : undefined)
      : roomOf(acrossRoom, tightCross, along, tightMain, missingCross ? "width" : undefined)
  const wrapping = layout.direction === "row" && layout.wrap === true
  const fixedCross = wrapping ? undefined : innerCross
  const crossAlign = (child: BoxNode): Scene.Point | "baseline" => {
    const mine = row ? alongY(child.align) : alongX(child.align)
    return mine ?? layout.align ?? "start"
  }
  return { row, main, cross, innerMain, maxMain, maxCross, gap, lineGap, flowRoom, wrapping, fixedCross, crossAlign }
}
type Axes = ReturnType<typeof axesOf>

const grows = (child: BoxNode, main: Axis) => child.grow !== undefined || fills(child, main)

const checkFlow = (
  layout: Flow,
  all: ReadonlyArray<Child>,
  { row, main, innerMain }: Axes,
  contentMain: boolean,
  { warn, fail }: Reports,
) => {
  for (const { child, where } of all) {
    if (positioned(child)) {
      warn(
        where,
        "ignored",
        `a ${layout.direction} places its children, so this one's at and anchor have no say: remove them, or put it in a group whose children overlap, the default`,
      )
    }
    if (child.grow !== undefined && child[main] !== undefined && child[main] !== "fill") {
      warn(
        where,
        "ignored",
        `it grows along its ${layout.direction}, which gives it its share as its ${main}, so its own ${main} has no say: remove it, or grow`,
      )
    }
    // In a row only a child's own `y` counts, in a column its `x`.
    const ignored = row ? alongX(child.align) : alongY(child.align)
    if (ignored !== undefined) {
      warn(
        where,
        "ignored",
        `a ${layout.direction} places its children along it by its justify, so its align's ${row ? "x" : "y"} has no say: remove it`,
      )
    }
  }
  if (innerMain === undefined && !contentMain) {
    for (const { child, where } of all) {
      if (!grows(child, main)) continue
      fail(
        where,
        "GrowWithoutRoom",
        `it ${child.grow === undefined ? "fills" : "grows"} along a ${layout.direction} that has no ${main}, so there's nothing to share: give the ${layout.direction} a ${main}, or "fill"`,
      )
    }
  }
}

/** Measure at the final cross size when it is known, including when trying a narrower line. */
const measureItems = (axes: Axes, contentMain: boolean, { byContent, measure, lay }: MeasureChildren) => {
  const { main, cross, innerMain, fixedCross, maxCross, flowRoom, wrapping } = axes
  const naturalSize = ({ child, where }: Child, limit?: number) => {
    const stripMain = grows(child, main) && (contentMain || innerMain !== undefined)
    const stuck = grows(child, main) && innerMain === undefined && !contentMain
    const known = fills(child, cross) && fixedCross !== undefined
    const strip: ReadonlyArray<Axis> = stripMain ? (known ? [main] : [cross, main]) : known ? [] : [cross]
    const mark: ReadonlyArray<Axis> = stripMain ? [main] : []
    const measured = strip.length === 0 ? child : byContent(child, strip, mark)
    const room = flowRoom(stuck ? 0 : limit, stuck, known ? fixedCross : maxCross, known)
    return measure(() => lay(measured, room, where))
  }
  const requestOf = (child: BoxNode, natural: number): Request => {
    if (grows(child, main) && innerMain !== undefined) return { kind: "grow", weight: child.grow ?? 1 }
    if (typeof child[main] === "number" || percent(child[main]) !== undefined) return { kind: "fixed", size: natural }
    if (grows(child, main) && !contentMain) return { kind: "fixed", size: 0 }
    return { kind: "content" }
  }
  const itemOf = (entry: Child): Item => {
    const flexes = innerMain !== undefined && grows(entry.child, main)
    const sized = flexes && !wrapping ? undefined : naturalSize(entry)
    const natural = sized?.[main] ?? 0
    return {
      ...entry,
      natural,
      request: requestOf(entry.child, natural),
      empty: !flexes && sized?.width === 0 && sized.height === 0,
    }
  }
  return { itemOf, take: (item: Item, limit: number) => naturalSize(item, limit)[main] }
}

/** A zero-size child takes no gap and cannot force a break. */
const breakLines = (items: ReadonlyArray<Item>, { wrapping, maxMain, gap }: Axes) => {
  if (!wrapping) return [items]
  const lines: Array<Array<Item>> = []
  let used = 0
  let shown = 0
  for (const item of items) {
    const line = lines.at(-1)
    if (
      line === undefined ||
      (maxMain !== undefined && !item.empty && shown > 0 && used + gap + item.natural > maxMain)
    ) {
      lines.push([item])
      used = item.natural
      shown = item.empty ? 0 : 1
    } else {
      line.push(item)
      used += item.empty || shown === 0 ? item.natural : gap + item.natural
      if (!item.empty) shown++
    }
  }
  return lines
}

interface Cell {
  readonly item: Item
  readonly align: Scene.Point | "baseline"
  sized: Sized
}

interface Line {
  readonly cells: ReadonlyArray<Cell>
  readonly count: number
  readonly gaps: number
  extent: number
}

const baselineOf = (cells: ReadonlyArray<Cell>) => {
  const held = cells.flatMap(({ align, sized }) =>
    align === "baseline" && sized.baseline !== undefined ? [sized] : [],
  )
  const above = Math.max(0, ...held.map((s) => s.baseline ?? 0))
  const below = Math.max(0, ...held.map((s) => s.height - (s.baseline ?? 0)))
  return { above, below }
}

/** Size every line before stretching its filling children to their final cross extent. */
const sizeLines = (
  items: ReadonlyArray<Child>,
  axes: Axes,
  contentMain: boolean,
  space: GroupRoom,
  measurements: MeasureChildren,
) => {
  const { main, cross, innerMain, maxMain, fixedCross, maxCross, crossAlign, flowRoom, gap, lineGap } = axes
  const { lay, measure, byContent } = measurements
  const { itemOf, take } = measureItems(axes, contentMain, measurements)
  const rows = breakLines(items.map(itemOf), axes)
  const shares = rows.map((row) => {
    const count = row.filter((item) => !item.empty).length
    const gaps = gap * Math.max(0, count - 1)
    const offers = lineShares(row, main, innerMain ?? maxMain, gaps, take)
    const layAt = (item: Item, across: number | undefined, tightCross: boolean, missingCross = false) => {
      const { child, where } = item
      const offer = offers.get(item)
      const given = flowRoom(offer?.size, offer?.tight ?? false, across, tightCross, missingCross)
      const room = item.request.kind === "grow" ? { ...given, shared: main } : given
      const strip = contentMain && grows(child, main)
      if (!tightCross && fills(child, cross)) {
        const measured = byContent(child, strip ? [cross, main] : [cross], strip ? [main] : [])
        return measure(() => lay(measured, room, where))
      }
      return lay(strip ? byContent(child, [main], [main]) : child, room, where)
    }
    return { row, count, gaps, layAt }
  })
  const lines = shares.map(({ row, count, gaps, layAt }) => {
    const cells = row.map((item) => {
      const tight = fixedCross !== undefined && fills(item.child, cross)
      return { item, align: crossAlign(item.child), sized: layAt(item, tight ? fixedCross : maxCross, tight) }
    })
    const { above, below } = baselineOf(cells)
    const extent = fixedCross ?? Math.max(0, above + below, ...cells.map(({ sized }) => sized[cross]))
    return { cells, count, gaps, extent, layAt }
  })
  if (fixedCross === undefined && lines.length > 0) {
    const content = sum(lines.map((line) => line.extent)) + lineGap * (lines.length - 1)
    const extra = space.settle(cross, content) - content
    for (const line of lines) {
      if (extra > 1e-6) line.extent += extra / lines.length
      const missing =
        line.extent === 0 &&
        (cross === "width" ? space.minWidth : space.minHeight) === undefined &&
        !line.cells.some(({ item, sized }) => supplies(item.child, sized, cross))
      for (const cell of line.cells) {
        if (!fills(cell.item.child, cross)) continue
        cell.sized = line.layAt(cell.item, line.extent, true, missing)
      }
    }
  }
  return lines
}

const placeLines = (lines: ReadonlyArray<Line>, layout: Flow, axes: Axes, { pad, settle }: GroupRoom): Arrangement => {
  const { row, main, cross, lineGap, gap } = axes
  const placed: Array<Placed> = []
  const used = (line: Line) => sum(line.cells.map(({ sized }) => sized[main])) + line.gaps
  const mainInside = settle(main, Math.max(0, ...lines.map(used)))
  const crossInside = settle(cross, sum(lines.map((line) => line.extent)) + lineGap * Math.max(0, lines.length - 1))
  let lineStart = row ? pad.top : pad.left
  for (const line of lines) {
    const spare = Math.max(0, mainInside - used(line))
    const k = Math.max(1, line.count)
    const justify = layout.justify ?? "start"
    const [lead, between] =
      justify === "between"
        ? [0, k > 1 ? spare / (k - 1) : 0]
        : justify === "around"
          ? [spare / k / 2, spare / k]
          : justify === "evenly"
            ? [spare / (k + 1), spare / (k + 1)]
            : [share(justify) * spare, 0]
    const acrossLine = lines.length === 1 ? crossInside : line.extent
    const { above } = baselineOf(line.cells)
    let cursor = (row ? pad.left : pad.top) + lead
    for (const {
      item: { index, empty },
      sized,
      align,
    } of line.cells) {
      const offset =
        align === "baseline" ? above - (sized.baseline ?? above) : share(align) * (acrossLine - sized[cross])
      placed.push(
        row
          ? { index, sized, x: cursor, y: lineStart + offset, lineAlign: undefined }
          : { index, sized, x: lineStart + offset, y: cursor, lineAlign: align === "baseline" ? undefined : align },
      )
      cursor += sized[main] + (empty ? 0 : gap + between)
    }
    lineStart += acrossLine + lineGap
  }
  return {
    placed,
    inW: row ? mainInside : crossInside,
    inH: row ? crossInside : mainInside,
    ...baselines(placed, layout.direction),
  }
}

export const flow = (
  layout: Flow,
  { space, items, measurements, fail }: LayoutInput,
  { warn, contentMain }: { readonly warn: Diagnostics["warn"]; readonly contentMain: boolean },
): Arrangement => {
  const axes = axesOf(layout, space)
  const measuringContent = axes.innerMain === undefined && contentMain
  checkFlow(layout, items, axes, measuringContent, { warn, fail })
  const lines = sizeLines(items, axes, measuringContent, space, measurements)
  return placeLines(lines, layout, axes, space)
}
