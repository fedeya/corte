import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import { make, type Part } from "@corte/core/internal/render-measure"
export { Part, added, make, type Measured } from "@corte/core/internal/render-measure"
import type * as Film from "@corte/core/Film"
import * as Measure from "@corte/runtime/Measure"
import * as SourceThreads from "@corte/core/internal/source-threads"
import * as Rasterizer from "@corte/core/Rasterizer"
import * as SpaceGpu from "@corte/space/internal/gpu"

/**
 * Where frames are drawn, with the device's tag reported as the CLI's `kind`.
 */
export const drawnOn = (device: Rasterizer.DeviceInfo) =>
  Rasterizer.DeviceInfo.match(device, {
    Gpu: ({ name, api, software }) => ({ kind: "gpu", name, api, software }),
    Cpu: ({ reason, detail }) => ({ kind: "cpu", reason, detail }),
  })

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

/** Where frames were drawn, as a line of a command's report. */
export const drawnOnLine = (device: Rasterizer.DeviceInfo) => `Drawn ${onDevice(device)}`

/**
 * What a frame took alone, warm: building it, drawing it, the parts of drawing it, and each world
 * of its 3D on the GPU.
 */
export interface Alone {
  readonly sceneMs: number
  readonly rasterMs: number
  readonly parts: ReadonlyArray<Part>
  readonly gpu: SpaceGpu.GpuTimes
  readonly runs: number
}

/**
 * The worlds of a frame's 3D on the GPU as a command tells them: each step that took 0.1 ms or
 * more, rounded, the longest first; nothing when no world was drawn.
 */
export const gpuFacts = (times: SpaceGpu.GpuTimes): SpaceGpu.GpuTimes | undefined =>
  times.worlds.length === 0 && times.untimed === 0
    ? undefined
    : {
        worlds: times.worlds.map(({ samples, steps, work }) => ({
          ...(work === undefined ? {} : { work }),
          samples,
          steps: steps
            .flatMap((step) => (step.ms < 0.1 ? [] : [{ ...step, ms: Number(step.ms.toFixed(1)) }]))
            .sort((a, b) => b.ms - a.ms),
        })),
        untimed: times.untimed,
      }

/** A step in words: `focus 21.3ms (3.6ms a sample)`, or `output 0.4ms` for one it ran once. */
const stepLine = (step: SpaceGpu.GpuStep) =>
  `${step.step} ${step.ms.toFixed(1)}ms${step.samples > 1 ? ` (${(step.ms / step.samples).toFixed(1)}ms a sample)` : ""}`

/**
 * A frame's 3D on the GPU in words, a line a world, its longest `most` steps: `Its 3D on the GPU,
 * 6 samples: focus 21.3ms (3.6ms a sample) · …`; and a line for worlds a GPU couldn't time.
 */
export const gpuLines = (times: SpaceGpu.GpuTimes, most = Infinity) => {
  const facts = gpuFacts(times)
  if (facts === undefined) return []
  const several = facts.worlds.length > 1
  return [
    ...facts.worlds.flatMap(({ samples, steps, work }, index) => {
      const which = [
        ...(several ? [`world ${index + 1} of ${facts.worlds.length}`] : []),
        ...(samples > 1 ? [`${samples} samples`] : []),
      ]
      const line = `Its 3D on the GPU${which.length === 0 ? "" : `, ${which.join(", ")}`}: ${steps.slice(0, most).map(stepLine).join(" · ")}`
      if (!work) return [line]
      return [
        line,
        ...(work.coveredPixels === 0
          ? []
          : [
              `Transparent overdraw · ${work.coveredPixels} pixels · ${(work.transparentLayers / work.coveredPixels).toFixed(2)} layers per covered pixel · peak ${work.peakLayers}${work.peakLayers >= 2048 ? "+" : ""} (main camera, first exposure)`,
            ]),
        `GPU transfers · ${work.uploadedBytes} bytes of frame data up · ${work.readbackBytes} picture bytes down · ${work.readbackWaitMs.toFixed(2)}ms readback wait · ${work.targetWaitMs.toFixed(2)}ms target wait`,
        `GPU cache hits/misses · targets ${work.targetHits}/${work.targetMisses} · columns ${work.columnHits}/${work.columnMisses} · surface pipelines ${work.pipelineHits}/${work.pipelineMisses}`,
      ]
    }),
    ...(facts.untimed === 0
      ? []
      : [
          `Its 3D on the GPU: ${facts.untimed === 1 ? "a world" : `${facts.untimed} worlds`} not timed, this GPU writes no times at the ends of its passes`,
        ]),
  ]
}

// How many times a frame is drawn again to measure it; the middle run is the one told.
const repeats = 3

/**
 * What building and drawing a frame takes alone, with nothing else in flight, once it's warm: the
 * middle of a few runs, and the parts of drawing it. Measured during a render, where frames in
 * flight wait on each other and on the main thread, a frame's parts take some of that wait; alone,
 * they're its own.
 */
export const frameAlone = Effect.fnUntraced(function* <E>(
  prepared: Film.Prepared<E>,
  canvas: Rasterizer.Canvas,
  frame: Film.FrameIndex,
  purpose: "frame" | "slowest" | "shot" = "frame",
) {
  const runs = purpose === "shot" ? 1 : repeats
  const measured = yield* make
  const once = (coverage: boolean) =>
    Effect.gen(function* () {
      const [sceneTime, built] = yield* Effect.timed(prepared.sceneAt(frame))
      // Alone, what the GPU drew meanwhile is this frame's 3D.
      const [gpu, [rasterTime]] = yield* SpaceGpu.timed(
        Effect.timed(
          canvas
            .rgba(built, { background: "#000000" })
            .pipe(Effect.catchTag("TextWithoutFontError", (error) => Effect.fail(error.inFrame(frame)))),
        ),
        coverage,
      )
      return { sceneMs: Duration.toMillis(sceneTime), rasterMs: Duration.toMillis(rasterTime), gpu }
    }).pipe(
      Effect.withSpan(Measure.frame, { attributes: { frame } }),
      Effect.withTracer(measured.tracer),
      // Its sources' own work, drawn here: a render's threads would add their pixels' travel.
      Effect.provideService(SourceThreads.Here, true),
      Effect.map((took) => ({ ...took, parts: measured.take(frame) })),
    )
  const all = yield* Effect.forEach(Array.from({ length: runs }), () => once(false))
  const sorted = [...all].sort((a, b) => a.sceneMs + a.rasterMs - (b.sceneMs + b.rasterMs))
  const middle = sorted[Math.floor(sorted.length / 2)] ?? {
    sceneMs: 0,
    rasterMs: 0,
    parts: [],
    gpu: { worlds: [], untimed: 0 },
  }
  const alone: Alone = { ...middle, runs }
  // Counting layers adds a colour attachment and a readback. Never include
  // that pass in the ordinary timings or a shot's percentiles.
  if (purpose === "shot") return alone
  // Automatic diagnostics on an ordinary render keep just the pass times.
  // Leave out the unmeasured coverage rather than reporting it as zero.
  if (purpose === "slowest") {
    const worlds = alone.gpu.worlds.map(({ samples, steps }) => ({ samples, steps }))
    return { ...alone, gpu: { ...alone.gpu, worlds } }
  }
  if (!alone.gpu.worlds.some((w) => w.steps.some((step) => step.step === "clear things"))) return alone
  const counted = yield* once(true)
  const worlds = alone.gpu.worlds.map((world, index) => {
    const work = counted.gpu.worlds[index]?.work
    if (!work || !world.work) return world
    const { coveredPixels, transparentLayers, peakLayers } = work
    return { ...world, work: { ...world.work, coveredPixels, transparentLayers, peakLayers } }
  })
  return { ...alone, gpu: { ...alone.gpu, worlds } }
})
