import * as Effect from "effect/Effect"
import type * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as Tracer from "effect/Tracer"
import * as Measure from "@corte/runtime/Measure"

// What a command learns from the spans corte opens round the parts of its work that can be slow:
// how long each part took in each frame, and in preparing. A tracer of its own records them as they
// end; a part's time is its own, without the parts inside it, so nothing is counted twice.

/** A part of the work, its kind and, for a source, an asset or a voice, which; and how long it took. */
export const Part = Schema.Struct({ kind: Schema.String, name: Schema.optional(Schema.String), ms: Schema.Finite })
export type Part = typeof Part.Type

/** Each span corte opens round a part of drawing a frame, by the kind of part it is. */
const drawing = new Map<string, string>([
  [Measure.drawing.source, "source"],
  [Measure.drawing.filters, "filters"],
  [Measure.drawing.footage, "footage"],
  [Measure.drawing.raster, "raster"],
])

/** Each span round a part of preparing, by the kind of part it is. */
const preparing = new Map<string, string>([
  ["Movie.open", "modules"],
  [Measure.preparing.fonts, "fonts"],
  [Measure.preparing.video, "video"],
  [Measure.preparing.sound, "sound"],
  [Measure.preparing.source, "source"],
  [Measure.preparing.timeline, "timeline"],
  [Measure.preparing.voices, "voices"],
  [Measure.preparing.footage, "footage"],
  [Measure.preparing.listening, "listening"],
  [Measure.preparing.film, "film"],
])

/** Parts added up by kind and name, the longest first. */
export const added = (parts: Iterable<Part>): ReadonlyArray<Part> => {
  const sums = new Map<string, Part>()
  for (const part of parts) {
    const key = `${part.kind}\u0000${part.name ?? ""}`
    const known = sums.get(key)
    sums.set(key, { ...part, ms: (known?.ms ?? 0) + part.ms })
  }
  return [...sums.values()].sort((a, b) => b.ms - a.ms)
}

/** What a measure has recorded, and the tracer that records it. */
export interface Measured {
  readonly tracer: Tracer.Tracer
  /** The parts of drawing a frame of the film, added up, taken once the frame is drawn. */
  readonly take: (frame: number) => ReadonlyArray<Part>
  /** The parts of preparing, added up, the longest first. */
  readonly prepared: () => ReadonlyArray<Part>
}

const parentSpan = (span: Tracer.Span) => {
  const parent = Option.getOrUndefined(span.parent)
  return parent?._tag === "Span" ? parent : undefined
}

/** A measure, to provide with `Effect.withTracer` round what it measures. */
export const make = Effect.sync((): Measured => {
  const frames = new Map<number, Array<Part>>()
  const prepare: Array<Part> = []
  // The time the measured parts inside each span took, for its own to leave out.
  const inside = new WeakMap<Tracer.AnySpan, number>()
  const record = (span: Tracer.Span) => {
    if (span.status._tag !== "Ended") return
    const ms = Number(span.status.endTime - span.status.startTime) / 1e6
    const kind = drawing.get(span.name) ?? preparing.get(span.name)
    // The frame it was for, and the part it was inside.
    let frame: number | undefined
    let owner: Tracer.Span | undefined
    for (let parent = parentSpan(span); parent !== undefined;) {
      if (owner === undefined && (drawing.has(parent.name) || preparing.has(parent.name))) owner = parent
      if (parent.name === Measure.frame) {
        const at = parent.attributes.get("frame")
        if (typeof at === "number") frame = at
        break
      }
      parent = parentSpan(parent)
    }
    if (kind === undefined) return
    if (owner !== undefined) inside.set(owner, (inside.get(owner) ?? 0) + ms)
    const named = span.attributes.get(Measure.name)
    const part: Part = {
      kind,
      ...(typeof named === "string" ? { name: named } : {}),
      ms: Math.max(0, ms - (inside.get(span) ?? 0)),
    }
    if (frame !== undefined && drawing.has(span.name)) {
      const known = frames.get(frame)
      if (known === undefined) frames.set(frame, [part])
      else known.push(part)
    } else if (frame === undefined && preparing.has(span.name)) prepare.push(part)
  }
  class Recorded extends Tracer.NativeSpan {
    override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>) {
      // A span ends once: a second end changes nothing, and isn't counted again.
      if (this.status._tag === "Ended") return
      super.end(endTime, exit)
      record(this)
    }
  }
  return {
    tracer: Tracer.make({ span: (options) => new Recorded(options) }),
    take: (frame) => {
      const parts = frames.get(frame) ?? []
      frames.delete(frame)
      return added(parts)
    },
    prepared: () => added(prepare),
  }
})
