import type * as Scene from "../scene.ts"
import * as Drawn from "./drawn.ts"
import { alignOf, alongX, alongY, positioned, share } from "./alignment.ts"
import { fills, bound, percent, type Axis, type BoxNode, type Sized } from "./sizing.ts"
import {
  baselines as groupBaselines,
  gaps,
  sum,
  waterLevel,
  type Arrangement,
  type Children,
  type GroupRoom,
  type Placed,
} from "./group-room.ts"

type Point = Scene.Point
const nothing: Sized = { width: 0, height: 0, emit: () => Drawn.Group({ children: [] }) }

export const flow = (layout: Scene.Row | Scene.Column, space: GroupRoom, children: Children): Arrangement => {
  const { lay, measure, fail, warn, placeAlong, byContent, measuredByContent } = children
  const { node, pad, padX, padY, innerW, innerH, maxW, maxH, childAt, settle, flowingChildren, roomOf } = space
  const placed: Array<Placed> = []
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
  const sizeMain = (sized: Sized) => (row ? sized.width : sized.height)
  const sizeCross = (sized: Sized) => (row ? sized.height : sized.width)
  const flowRoom = (
    along: number | undefined,
    tightMain: boolean,
    acrossRoom: number | undefined,
    tightCross: boolean,
  ) => (row ? roomOf(along, tightMain, acrossRoom, tightCross) : roomOf(acrossRoom, tightCross, along, tightMain))

  const all = flowingChildren
  if (!row) for (const { child } of all) placeAlong(child, alignOf(child.align, layout.align).x)
  for (const { child, index } of all) {
    if (positioned(child)) {
      warn(
        childAt(child, index),
        "ignored",
        `a ${layout.direction} places its children, so this one's at and anchor have no say: remove them, or put it in a group whose children overlap, the default`,
      )
    }
    if (child.grow !== undefined && child[main] !== undefined && child[main] !== "fill") {
      warn(
        childAt(child, index),
        "ignored",
        `it grows along its ${layout.direction}, which gives it its share as its ${main}, so its own ${main} has no say: remove it, or grow`,
      )
    }
    // In a row only a child's own `y` counts, in a column its `x`.
    const ignored = row ? alongX(child.align) : alongY(child.align)
    if (ignored !== undefined) {
      warn(
        childAt(child, index),
        "ignored",
        `a ${layout.direction} places its children along it by its justify, so its align's ${row ? "x" : "y"} has no say: remove it`,
      )
    }
  }
  const grows = (child: BoxNode) => child.grow !== undefined || fills(child, main)
  const weight = (child: BoxNode) => child.grow ?? (fills(child, main) ? 1 : 0)
  const unbounded = innerMain === undefined
  const contentMain = unbounded && measuredByContent(node, main)
  if (!contentMain) {
    for (const { child, index } of all.filter(({ child }) => grows(child) && unbounded)) {
      fail(
        childAt(child, index),
        "GrowWithoutRoom",
        `it ${child.grow === undefined ? "fills" : "grows"} along a ${layout.direction} that has no ${main}, so there's nothing to share: give the ${layout.direction} a ${main}, or "fill"`,
      )
    }
  }
  const flexes = (child: BoxNode) => grows(child) && !unbounded
  const sizedAlong = (child: BoxNode) => typeof child[main] === "number" || percent(child[main]) !== undefined
  const fillsAcross = (child: BoxNode) => fills(child, cross)
  const wrapping = layout.direction === "row" && layout.wrap === true
  const crossKnown = innerCross !== undefined && !wrapping
  const crossAlign = (child: BoxNode): Point | "baseline" => {
    const mine = row ? alongY(child.align) : alongX(child.align)
    return mine ?? layout.align ?? "start"
  }
  // While measuring a child along `main`, keep its final cross size when the cross axis is
  // already known, so a filling row inside a column measures at its real width instead of
  // collapsing its growing children.
  const measureAcross = (child: BoxNode, stripMain: boolean) => {
    const known = fillsAcross(child) && crossKnown
    const strip: ReadonlyArray<Axis> = stripMain ? (known ? [main] : [cross, main]) : known ? [] : [cross]
    const mark: ReadonlyArray<Axis> = stripMain ? [main] : []
    return {
      measured: strip.length === 0 && mark.length === 0 ? child : byContent(child, strip, mark),
      across: known ? innerCross : maxCross,
      tightCross: known,
    }
  }

  // 1. What each takes along by its content. What grows is measured too where lines wrap, to
  //    know where they break, as Yoga and Compose's FlowRow do.
  const natural = new Map<number, Sized>()
  for (const { child, index } of all.filter(({ child }) => !flexes(child) || wrapping)) {
    const stuck = grows(child) && unbounded && !contentMain
    const { measured, across, tightCross } = measureAcross(child, flexes(child) || (grows(child) && contentMain))
    natural.set(
      index,
      measure(() => lay(measured, flowRoom(stuck ? 0 : undefined, stuck, across, tightCross), childAt(child, index))),
    )
  }
  // What measures nothing either way, text at no size, takes no gap, as SwiftUI's empty views:
  // a title animated up from 0 doesn't push the rest a gap away.
  const empty = new Set(
    all.flatMap(({ child, index }) => {
      const sized = natural.get(index)
      return !flexes(child) && sized !== undefined && sized.width === 0 && sized.height === 0 ? [index] : []
    }),
  )
  const gapsIn = (line: ReadonlyArray<{ index: number }>) =>
    gap * Math.max(0, line.filter(({ index }) => !empty.has(index)).length - 1)
  const lines: Array<Array<{ child: BoxNode; index: number }>> = []
  if (wrapping) {
    // What's empty takes no gap here either, so it moves no break.
    let used = 0
    let shown = 0
    for (const entry of all) {
      const along = sizeMain(natural.get(entry.index) ?? nothing)
      const blank = empty.has(entry.index)
      const line = lines.at(-1)
      if (line === undefined || (maxMain !== undefined && !blank && shown > 0 && used + gap + along > maxMain)) {
        lines.push([entry])
        used = along
        shown = blank ? 0 : 1
      } else {
        line.push(entry)
        used += blank || shown === 0 ? along : gap + along
        if (!blank) shown++
      }
    }
  } else lines.push(all)
  const lineOf = new Map(lines.flatMap((line, n) => line.map(({ index }) => [index, n] as const)))

  // 2. Shares along, line by line: what doesn't fit its content gets at most a water level of
  //    what's left, so a long title wraps instead of pushing out the rest; what grows shares the
  //    remainder by weight, 0 included.
  const along = new Map<number, { readonly size: number; readonly tight: boolean; readonly capped: boolean }>()
  for (const line of lines) {
    const gaps = gapsIn(line)
    const fixed = line.filter(({ child }) => !flexes(child) && sizedAlong(child))
    const auto = line.filter(({ child }) => !flexes(child) && !sizedAlong(child))
    const flexing = line.filter(({ child }) => flexes(child))
    const fixedSum = sum(fixed.map(({ index }) => sizeMain(natural.get(index) ?? nothing)))
    const bounded = innerMain ?? maxMain
    for (const { index } of fixed) {
      along.set(index, { size: sizeMain(natural.get(index) ?? nothing), tight: true, capped: false })
    }
    let autoSum = 0
    // One that grows where there's nothing to share was reported: it gets nothing.
    for (const { index } of auto.filter(({ child }) => grows(child) && !contentMain)) {
      along.set(index, { size: 0, tight: true, capped: false })
    }
    // Beside what grows, one that doesn't gets at most an even share, as SwiftUI's stacks offer
    // their least flexible children first. One that can't shrink to its share, text at its
    // smallest size, keeps what it takes, and the rest share what that leaves.
    let pending = auto.filter(({ child }) => !grows(child) || contentMain)
    let room = bounded === undefined ? undefined : Math.max(0, bounded - gaps - fixedSum)
    const growing = sum(flexing.map(({ child }) => weight(child)))
    while (pending.length > 0) {
      const level =
        room === undefined
          ? Number.POSITIVE_INFINITY
          : waterLevel(
              pending.map(({ index }) => sizeMain(natural.get(index) ?? nothing)),
              room,
              growing,
            )
      const shares = pending.map(({ child, index }) => {
        const want = sizeMain(natural.get(index) ?? nothing)
        if (want <= level) return { index, size: want, capped: false }
        // Capped, it wraps to its cap and may take less: what grows beside it gets the rest.
        const { measured, across, tightCross } = measureAcross(child, grows(child) && contentMain)
        const taken = sizeMain(
          measure(() => lay(measured, flowRoom(level, false, across, tightCross), childAt(child, index))),
        )
        return { index, size: taken, capped: true }
      })
      const stubborn = shares.filter(({ size, capped }) => capped && size > level + 0.5)
      if (stubborn.length === 0 || stubborn.length === pending.length) {
        for (const { index, size, capped } of shares) {
          along.set(index, { size, tight: false, capped })
          autoSum += size
        }
        break
      }
      for (const { index, size } of stubborn) {
        along.set(index, { size, tight: false, capped: true })
        autoSum += size
      }
      room = room === undefined ? undefined : Math.max(0, room - sum(stubborn.map(({ size }) => size)))
      pending = pending.filter(({ index }) => !stubborn.some((taken) => taken.index === index))
    }
    // What grows shares what's left by weight. One its least or most holds is held there, and the
    // rest share what that leaves, as CSS's flexbox resolves flexible lengths: all held to their
    // most when they'd take too much in all, to their least when too little.
    let leftover = Math.max(0, (innerMain ?? 0) - gaps - fixedSum - autoSum)
    let open = flexing
    while (open.length > 0) {
      const weights = sum(open.map(({ child }) => weight(child)))
      const shares = open.map(({ child, index }) => {
        // Weights that add up to less than 1 take only that share of what's left, as CSS's flex-grow.
        const part = weights === 0 ? 0 : weights < 1 ? weight(child) : weight(child) / weights
        const want = leftover * part
        return { index, want, size: bound(child, main, want) }
      })
      const off = sum(shares.map(({ want, size }) => size - want))
      const held = shares.filter(({ want, size }) =>
        Math.abs(off) < 1e-6 ? Math.abs(size - want) > 1e-6 : off > 0 ? size > want + 1e-6 : size < want - 1e-6,
      )
      if (held.length === 0) {
        for (const { index, size } of shares) along.set(index, { size, tight: true, capped: false })
        break
      }
      for (const { index, size } of held) along.set(index, { size, tight: true, capped: false })
      leftover = Math.max(0, leftover - sum(held.map(({ size }) => size)))
      open = open.filter(({ index }) => !held.some((one) => one.index === index))
    }
  }

  // 3. Across: its own size, or the line's biggest child, those that fill across measured by
  //    their content, as CSS's stretch is. Then what fills across takes the line's.
  const layAt = (index: number, child: BoxNode, acrossRoom: number | undefined, tightCross: boolean) => {
    const { size, tight, capped } = along.get(index) ?? { size: 0, tight: true, capped: false }
    const room = flowRoom(tight || capped ? size : undefined, tight, acrossRoom, tightCross)
    // What grows takes its share, whatever size it says along, as Flutter's `Expanded` does.
    return lay(child, flexes(child) ? { ...room, shared: main } : room, childAt(child, index))
  }
  const laid = new Map<number, Sized>()
  for (const { child, index } of all) {
    const stripMain = grows(child) && contentMain
    const target = stripMain ? byContent(child, [main], [main]) : child
    laid.set(
      index,
      fillsAcross(child) && crossKnown
        ? layAt(index, target, innerCross, true)
        : fillsAcross(child)
          ? measure(() =>
              layAt(
                index,
                byContent(child, stripMain ? [cross, main] : [cross], stripMain ? [main] : []),
                maxCross,
                false,
              ),
            )
          : layAt(index, target, maxCross, false),
    )
  }
  // By baseline, a line reaches from its highest ascent to its lowest descent, as Flutter's rows do.
  // What has no baseline sits at the top, so its height counts as any child's, not as a descent.
  const byBaseline = (line: ReadonlyArray<{ child: BoxNode; index: number }>) => {
    const held = line.flatMap(({ child, index }) => {
      const sized = laid.get(index)
      return crossAlign(child) === "baseline" && sized?.baseline !== undefined ? [sized] : []
    })
    const above = Math.max(0, ...held.map((sized) => sized.baseline ?? 0))
    return above + Math.max(0, ...held.map((sized) => sized.height - (sized.baseline ?? 0)))
  }
  const lineCross = lines.map((line) =>
    crossKnown
      ? (innerCross ?? 0)
      : Math.max(0, byBaseline(line), ...line.map(({ index }) => sizeCross(laid.get(index) ?? nothing))),
  )
  // Its least, or its own size where its lines wrap, may make it bigger across than its lines:
  // they share the rest, as CSS's lines stretch, before what fills across takes theirs.
  if (!crossKnown && lines.length > 0) {
    const content = sum(lineCross) + lineGap * (lines.length - 1)
    const extra = settle(cross, innerCross, content, row ? padY : padX) - content
    if (extra > 1e-6) lineCross.forEach((size, n) => (lineCross[n] = size + extra / lines.length))
  }
  for (const { child, index } of all.filter(({ child }) => fillsAcross(child) && !crossKnown)) {
    const target = grows(child) && contentMain ? byContent(child, [main], [main]) : child
    laid.set(index, layAt(index, target, lineCross[lineOf.get(index) ?? 0] ?? 0, true))
  }

  // 4. Place, line by line.
  const used = (line: ReadonlyArray<{ index: number }>) =>
    sum(line.map(({ index }) => sizeMain(laid.get(index) ?? nothing))) + gapsIn(line)
  const mainInside = settle(main, innerMain, Math.max(0, ...lines.map(used)), row ? padX : padY)
  const crossInside = settle(
    cross,
    innerCross,
    sum(lineCross) + lineGap * Math.max(0, lines.length - 1),
    row ? padY : padX,
  )
  let lineStart = row ? pad.top : pad.left
  for (const [n, line] of lines.entries()) {
    const spare = Math.max(0, mainInside - used(line))
    const k = Math.max(1, line.filter(({ index }) => !empty.has(index)).length)
    const justify = layout.justify ?? "start"
    const [lead, between] =
      justify === "between"
        ? [0, k > 1 ? spare / (k - 1) : 0]
        : justify === "around"
          ? [spare / k / 2, spare / k]
          : justify === "evenly"
            ? [spare / (k + 1), spare / (k + 1)]
            : [share(justify) * spare, 0]
    const acrossLine = lines.length === 1 ? crossInside : (lineCross[n] ?? 0)
    const baselines = line.map(({ index }) => laid.get(index)?.baseline)
    const top = Math.max(
      0,
      ...line.flatMap(({ child }, i) => (crossAlign(child) === "baseline" ? [baselines[i] ?? 0] : [])),
    )
    let cursor = (row ? pad.left : pad.top) + lead
    for (const [i, { child, index }] of line.entries()) {
      const sized = laid.get(index) ?? nothing
      const align = crossAlign(child)
      // By baseline, what has none sits at the top, as Flutter's children do.
      const offset = align === "baseline" ? top - (baselines[i] ?? top) : share(align) * (acrossLine - sizeCross(sized))
      placed.push(
        row ? { index, sized, x: cursor, y: lineStart + offset } : { index, sized, x: lineStart + offset, y: cursor },
      )
      cursor += sizeMain(sized) + (empty.has(index) ? 0 : gap + between)
    }
    lineStart += acrossLine + lineGap
  }
  return {
    placed,
    inW: row ? mainInside : crossInside,
    inH: row ? crossInside : mainInside,
    ...groupBaselines(placed, layout.direction),
  }
}
