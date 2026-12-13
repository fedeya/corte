import type { Child } from "./arrangement.ts"
import { sum, waterLevel } from "./distribution.ts"
import { bound, type Axis } from "./sizing.ts"

/** A child's request along a row or column, before the line shares its space. */
export type Request =
  | { readonly kind: "fixed"; readonly size: number }
  | { readonly kind: "content" }
  | { readonly kind: "grow"; readonly weight: number }

export interface Item extends Child {
  readonly request: Request
  readonly empty: boolean
  readonly natural: number
}

/** Only exact sizes and capped content need an offer. Other children keep their natural size. */
interface Offer {
  readonly size: number
  readonly tight: boolean
}

type Weighted = { readonly item: Item; readonly weight: number }
type Take = (item: Item, cap: number) => number

/** Give the children that cannot shrink their measured size, then divide the rest again. */
const fitContent = (
  pending: Array<Item>,
  room: number | undefined,
  growing: number,
  take: Take,
  offers: Map<Item, Offer>,
) => {
  let used = 0
  while (pending.length > 0) {
    const level =
      room === undefined
        ? Number.POSITIVE_INFINITY
        : waterLevel(
            pending.map((item) => item.natural),
            room,
            growing,
          )
    const shares = pending.map((item) => {
      const capped = item.natural > level
      return { item, capped, size: capped ? take(item, level) : item.natural }
    })
    const stubborn = shares.filter(({ size, capped }) => capped && size > level + 0.5)
    const done = stubborn.length === 0 || stubborn.length === pending.length
    for (const { item, size, capped } of done ? shares : stubborn) {
      if (capped) offers.set(item, { size, tight: false })
      used += size
    }
    if (done) break
    room = room === undefined ? undefined : Math.max(0, room - sum(stubborn.map(({ size }) => size)))
    pending = pending.filter((item) => !offers.has(item))
  }
  return used
}

/** Resolve flexible lengths as in CSS. Freeze children held by their limits and redistribute. */
const distribute = (open: Array<Weighted>, main: Axis, leftover: number, offers: Map<Item, Offer>) => {
  while (open.length > 0) {
    const weights = sum(open.map(({ weight }) => weight))
    const shares = open.map(({ item, weight }) => {
      // Weights that add up to less than 1 take only that share of what's left, as CSS's flex-grow.
      const part = weights === 0 ? 0 : weights < 1 ? weight : weight / weights
      const want = leftover * part
      return { item, want, size: bound(item.child, main, want) }
    })
    const off = sum(shares.map(({ want, size }) => size - want))
    const held = shares.filter(({ want, size }) =>
      Math.abs(off) < 1e-6 ? Math.abs(size - want) > 1e-6 : off > 0 ? size > want + 1e-6 : size < want - 1e-6,
    )
    if (held.length === 0) {
      for (const { item, size } of shares) offers.set(item, { size, tight: true })
      break
    }
    for (const { item, size } of held) offers.set(item, { size, tight: true })
    leftover = Math.max(0, leftover - sum(held.map(({ size }) => size)))
    open = open.filter(({ item }) => !offers.has(item))
  }
}

export const lineShares = (
  items: ReadonlyArray<Item>,
  main: Axis,
  limit: number | undefined,
  gaps: number,
  take: Take,
) => {
  const offers = new Map<Item, Offer>()
  const content: Array<Item> = []
  const growing: Array<Weighted> = []
  let fixed = 0
  for (const item of items) {
    const request = item.request
    switch (request.kind) {
      case "fixed":
        fixed += request.size
        offers.set(item, { size: request.size, tight: true })
        break
      case "content":
        content.push(item)
        break
      case "grow":
        growing.push({ item, weight: request.weight })
        break
    }
  }
  const room = limit === undefined ? undefined : Math.max(0, limit - gaps - fixed)
  const used = fitContent(content, room, sum(growing.map(({ weight }) => weight)), take, offers)
  distribute(growing, main, Math.max(0, (room ?? 0) - used), offers)
  return offers
}
