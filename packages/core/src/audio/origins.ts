import type * as PlaybackId from "../film/playback-id.ts"

export type Playback = PlaybackId.Id & { readonly name: string; readonly startFrame: number }
export type Path = PlaybackId.Path<typeof PlaybackId.Line.Type | typeof PlaybackId.Sound.Type>

// A playback in this cut, and the input it carries from the cut inside it.
// Keep no samples here. Cached stems can retain these paths without their source buffers.
interface Origin {
  readonly playback: Playback
  readonly inner?: Origin
}

export interface Span {
  readonly start: number
  readonly end: number
}

// Half-open intervals in mix samples. A return can depend on several inputs even
// where only one plays. The same list of owners is shared across its intervals.
export type Signal = ReadonlyArray<Span & { readonly origins: ReadonlyArray<Origin> }>

export const placed = (playback: Playback, start: number, end: number): Signal =>
  end > start ? [{ start, end, origins: [{ playback }] }] : []

export const nested = (playback: Playback, signal: Signal, sample: (at: number) => number): Signal => {
  const paths = new Map<ReadonlyArray<Origin>, ReadonlyArray<Origin>>()
  return signal.flatMap((part) => {
    const start = sample(part.start)
    const end = sample(part.end)
    if (end <= start) return []
    const known = paths.get(part.origins)
    if (known !== undefined) return [{ start, end, origins: known }]
    const origins = part.origins.map((inner) => ({ playback, inner }))
    paths.set(part.origins, origins)
    return [{ start, end, origins }]
  })
}

export const between = (signal: Signal, from: number, to: number): Signal =>
  signal.flatMap((part) => {
    const start = Math.max(from, part.start)
    const end = Math.min(to, part.end)
    return end > start ? [{ start, end, origins: part.origins }] : []
  })

// A return with many disjoint intervals still contributes its input list just once.
export const inputs = (signal: Signal) => {
  const groups = new Set(signal.map((part) => part.origins))
  const inputs = new Set<Origin>()
  for (const group of groups) {
    for (const origin of group) inputs.add(origin)
  }
  return inputs
}

const matches = (origin: Origin, path: Path, depth: number): boolean => {
  const id = path.through[depth] ?? path
  return (
    origin.playback._tag === id._tag &&
    origin.playback.index === id.index &&
    (origin.inner === undefined ? depth === path.through.length : matches(origin.inner, path, depth + 1))
  )
}

export const side = (signal: Signal, path: Path) => {
  let own = false
  let rest = false
  for (const part of signal) {
    for (const origin of part.origins) {
      if (matches(origin, path, 0)) own = true
      else rest = true
      if (own && rest) return "shared"
    }
  }
  return own ? "own" : "rest"
}

// A limiter warning identifies the placement in the film, combining all stems of a nest.
export const sole = (signal: Signal) => {
  const first = signal[0]?.origins[0]?.playback
  return signal.every((part) => part.origins.every(({ playback }) => playback === first)) ? first : undefined
}
