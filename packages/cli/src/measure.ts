import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Exit from "effect/Exit"
import * as Schema from "effect/Schema"
import * as Tracer from "effect/Tracer"
import type * as Composition from "@corte/core/Composition"
import * as Measure from "@corte/core/internal/measure"
import * as SourceThreads from "@corte/core/internal/source-threads"
import type * as Rasterizer from "@corte/core/Rasterizer"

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
  [Measure.drawing.svg, "svg"],
  [Measure.drawing.raster, "raster"],
])

/** Each span round a part of preparing, by the kind of part it is. */
const preparing = new Map<string, string>([
  ["CLI.loadComposition", "modules"],
  [Measure.preparing.fonts, "fonts"],
  [Measure.preparing.video, "video"],
  [Measure.preparing.sound, "sound"],
  [Measure.preparing.source, "source"],
  [Measure.preparing.timeline, "timeline"],
  [Measure.preparing.voices, "voices"],
  [Measure.preparing.footage, "footage"],
  [Measure.preparing.listening, "listening"],
  [Measure.preparing.composition, "composition"],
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

/**
 * Where frames are drawn, with the device's tag reported as the CLI's `kind`.
 */
export const drawnOn = (device: Rasterizer.DeviceInfo) =>
  device._tag === "Gpu"
    ? { kind: "gpu", name: device.name, api: device.api, software: device.software }
    : { kind: "cpu", reason: device.reason, detail: device.detail }

// Why a rasterizer draws on the CPU, in words.
const whyCpu: Record<Extract<Rasterizer.DeviceInfo, { readonly _tag: "Cpu" }>["reason"], (detail: string) => string> = {
  selected: (detail) => detail,
  missing: (detail) => `GPU unavailable (${detail})`,
  emulated: (detail) => `the only GPU, ${detail}, is emulated in software`,
}

/** Where frames are drawn, in words: `on the GPU: Apple M3 Max, through Metal`, or on the CPU and why. */
export const onDevice = (device: Rasterizer.DeviceInfo) =>
  device._tag === "Gpu"
    ? `on the GPU: ${device.name}, through ${device.api}${device.software ? " (emulated in software)" : ""}`
    : `on the CPU: ${whyCpu[device.reason](device.detail)}`

/**
 * What a process asks the processes it splits a render among to draw on: where it draws itself, so
 * the parts draw alike, and one that can't fails rather than draw elsewhere.
 */
export const askedOf = (device: Rasterizer.DeviceInfo): "gpu" | "cpu" => (device._tag === "Gpu" ? "gpu" : "cpu")

/** Where frames were drawn, as a line of a command's report. */
export const drawnOnLine = (device: Rasterizer.DeviceInfo) => `Drawn ${onDevice(device)}`

/** What a measure has recorded, and the tracer that records it. */
export interface Measured {
  readonly tracer: Tracer.Tracer
  /** The parts of drawing a frame of the composition, added up, taken once the frame is drawn. */
  readonly take: (frame: number) => ReadonlyArray<Part>
  /** The parts of preparing, added up, the longest first. */
  readonly prepared: () => ReadonlyArray<Part>
}

const spanOf = (parent: Tracer.AnySpan | undefined) => (parent?._tag === "Span" ? parent : undefined)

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
    for (let parent = spanOf(span.parent._tag === "Some" ? span.parent.value : undefined); parent !== undefined;) {
      if (owner === undefined && (drawing.has(parent.name) || preparing.has(parent.name))) owner = parent
      if (parent.name === Measure.frame) {
        const at = parent.attributes.get("frame")
        if (typeof at === "number") frame = at
        break
      }
      parent = spanOf(parent.parent._tag === "Some" ? parent.parent.value : undefined)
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

/** What a frame took alone, warm: building it, drawing it, and the parts of drawing it. */
export interface Alone {
  readonly sceneMs: number
  readonly rasterMs: number
  readonly parts: ReadonlyArray<Part>
  readonly runs: number
}

// How many times a frame is drawn again to measure it; the middle run is the one told.
const runs = 3

/**
 * What building and drawing a frame takes alone, with nothing else in flight, once it's warm: the
 * middle of a few runs, and the parts of drawing it. Measured during a render, where frames in
 * flight wait on each other and on the main thread, a frame's parts take some of that wait; alone,
 * they're its own.
 */
export const frameAlone = Effect.fnUntraced(function* <E>(
  prepared: Composition.Prepared<E>,
  canvas: Rasterizer.Canvas,
  frame: Composition.FrameIndex,
) {
  const measured = yield* make
  const once = Effect.gen(function* () {
    const [sceneTime, built] = yield* Effect.timed(prepared.sceneAt(frame))
    const [rasterTime] = yield* Effect.timed(
      canvas
        .rgba(built, { background: "#000000" })
        .pipe(Effect.catchTag("TextWithoutFontError", (error) => Effect.fail(error.inFrame(frame)))),
    )
    return { sceneMs: Duration.toMillis(sceneTime), rasterMs: Duration.toMillis(rasterTime) }
  }).pipe(
    Effect.withSpan(Measure.frame, { attributes: { frame } }),
    Effect.withTracer(measured.tracer),
    // Its sources' own work, drawn here: a render's threads would add their pixels' travel.
    Effect.provideService(SourceThreads.Here, true),
    Effect.map((took) => ({ ...took, parts: measured.take(frame) })),
  )
  const all = yield* Effect.forEach(Array.from({ length: runs }), () => once)
  const sorted = [...all].sort((a, b) => a.sceneMs + a.rasterMs - (b.sceneMs + b.rasterMs))
  const middle = sorted[Math.floor(sorted.length / 2)] ?? { sceneMs: 0, rasterMs: 0, parts: [] }
  const alone: Alone = { ...middle, runs }
  return alone
})
