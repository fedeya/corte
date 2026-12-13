import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import * as Plan from "../src/render/plan.ts"
import * as Encoding from "../src/render/encoding/encode.ts"

const hd = { width: 1920, height: 1080 }
const ultra = { width: 3840, height: 2160 }
const GiB = 1024 ** 3

it("budgets full frames by area, available bytes and how long pixels are held", () => {
  expect(Plan.frameBudget(hd, "record", 4 * GiB)).toBe(16)
  expect(Plan.frameBudget(hd, "incremental", 4 * GiB)).toBe(8)
  expect(Plan.frameBudget(ultra, "incremental", 4 * GiB)).toBe(2)
  expect(Plan.frameBudget(ultra, "frames", GiB)).toBe(8)
  expect(Plan.frameBudget(ultra, "record", GiB)).toBe(2)
  expect(Plan.frameBudget(ultra, "record", 0)).toBe(1)
  expect(Plan.frameBudget({ width: 2160, height: 3840 }, "incremental", 32 * GiB)).toBe(2)
})

it.effect("shares one budget across processes, keeping one slot each, and a single GIF palette", () =>
  Effect.gen(function* () {
    const cores = yield* Plan.defaultConcurrency
    const settings = { output: "clip.mp4", processes: 3, incremental: true }
    const lanes = yield* Plan.plan(120, hd, settings)
    expect(lanes.shares).toHaveLength(3)
    expect(lanes.concurrency).toBe(Math.max(1, Math.floor(Math.min(8, cores) / 3)))
    const few = yield* Plan.plan(2, ultra, settings)
    expect(few.shares).toHaveLength(2)
    expect(few.concurrency).toBe(1)
    const gif = yield* Plan.plan(120, hd, { ...settings, output: "clip.gif" })
    expect(gif.shares).toHaveLength(1)
    expect(gif.concurrency).toBe(Math.min(8, cores))
  }).pipe(Effect.provideService(Plan.AvailableMemory, Effect.succeed(4 * GiB))),
)

it.effect("honors explicit concurrency per process without consulting available memory", () =>
  Effect.gen(function* () {
    const options = { output: "clip.mp4", processes: 3, concurrency: 7 }
    expect(yield* Plan.plan(120, ultra, options)).toMatchObject({
      concurrency: 7,
      encoderCores: Math.max(1, Math.round((yield* Plan.defaultConcurrency) / 3)),
    })
    for (const concurrency of [0, 1.5, 65]) {
      const error = yield* Effect.flip(Plan.plan(120, hd, { ...options, concurrency }))
      expect(Schema.isSchemaError(error)).toBe(true)
    }
  }).pipe(Effect.provideService(Plan.AvailableMemory, Effect.die("unexpected memory probe"))),
)

it("limits simultaneous encoders without changing a piece's thread count under memory pressure", () => {
  const part = { file: "a.mp4", startFrame: 0, durationInFrames: 120 }
  const options = {
    format: "mp4",
    encoder: "libx264",
    pieces: [part, { ...part, startFrame: 120, file: "b.mp4" }],
    encoderCores: 16,
    concurrency: 16,
  } satisfies Encoding.RecordOptions
  expect(Encoding.shares(options)).toEqual({ encoding: 2, threads: 8 })
  expect(Encoding.shares({ ...options, concurrency: 1 })).toEqual({ encoding: 1, threads: 8 })
})
