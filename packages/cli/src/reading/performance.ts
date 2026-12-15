import * as Effect from "effect/Effect"
import * as Film from "@corte/core/Film"
import * as Rasterizer from "@corte/core/Rasterizer"
import type * as SpaceGpu from "@corte/space/internal/gpu"
import type * as Screen from "../terminal/screen.ts"
import * as Measure from "../measure.ts"

// Nearest-rank percentiles, one observation per frame. A pass absent from
// a frame contributes zero. A device without timestamps contributes no data.
export const distribution = (values: ReadonlyArray<number>) => {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (p: number) => sorted[Math.ceil(p * sorted.length) - 1] ?? 0
  const half = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? at(0.5) : (at(0.5) + (sorted[half] ?? 0)) / 2
  return { median, p95: at(0.95) }
}

export const cadence = ({ draws }: Pick<Screen.Render, "draws">, prepareMs: number) => {
  if (draws === undefined) return undefined
  const { firstMs, lastMs, count } = draws
  return {
    firstFrameMs: Math.round(prepareMs + firstMs),
    ...(lastMs > firstMs && count > 1
      ? { sustainedFps: Number((((count - 1) * 1000) / (lastMs - firstMs)).toFixed(2)) }
      : {}),
  }
}

export const stepsOf = (frames: ReadonlyArray<SpaceGpu.GpuTimes>) => {
  const timed = frames.filter((gpu) => gpu.untimed === 0)
  const names = new Set<SpaceGpu.GpuStepName>()
  const rows = timed.map(({ worlds }) => {
    const totals = new Map<SpaceGpu.GpuStepName, number>()
    for (const world of worlds) {
      for (const { step, ms } of world.steps) {
        names.add(step)
        totals.set(step, (totals.get(step) ?? 0) + ms)
      }
    }
    return totals
  })
  return {
    untimedFrames: frames.length - timed.length,
    steps: [...names]
      .map((step) => {
        const { median, p95 } = distribution(rows.map((row) => row.get(step) ?? 0))
        return { step, medianMs: Number(median.toFixed(3)), p95Ms: Number(p95.toFixed(3)) }
      })
      .sort((a, b) => b.p95Ms - a.p95Ms),
  }
}

// Measure after delivery so GPU query readback never serializes the real
// render. Draw each distinct frame once, even where two shots overlap.
export const perShot = <E>(prepared: Film.Prepared<E>, render: Screen.Render) =>
  Effect.gen(function* () {
    const canvas = yield* (yield* Rasterizer.Rasterizer).prepare(prepared.assets)
    const shots = render.shots.length === 0 ? [{ name: "film", from: 0, to: render.count }] : render.shots
    const all = yield* Effect.forEach(
      Array.from({ length: render.count }, (_, index) => index),
      (index) =>
        Measure.frameAlone(prepared, canvas, Film.FrameIndex.make(index + render.offset), "shot").pipe(
          Effect.map((sample) => sample.gpu),
        ),
      { concurrency: 1 },
    )
    return shots.map((shot) => {
      const frames = all.slice(shot.from, shot.to)
      return { shot: shot.name, startFrame: shot.from + render.offset, frames: frames.length, ...stepsOf(frames) }
    })
  }).pipe(Effect.scoped)
