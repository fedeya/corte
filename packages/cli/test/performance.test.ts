import { expect, it } from "@effect/vitest"
import { hotSpots } from "../src/commands/benchmark.ts"
import { cadence, distribution, stepsOf } from "../src/reading/performance.ts"
import { unspent } from "../src/terminal/screen.ts"

it("combines the same step across worlds before taking percentiles, keeping absent and untimed frames apart", () => {
  const world = (ms: number) => ({ samples: 1, steps: [{ step: "focus", ms, samples: 1 }] }) as const
  const taken = stepsOf([
    { worlds: [world(6), world(5)], untimed: 0 },
    { worlds: [], untimed: 0 },
    { worlds: [world(90)], untimed: 1 },
  ])
  expect(taken).toEqual({ untimedFrames: 1, steps: [{ step: "focus", medianMs: 5.5, p95Ms: 11 }] })
  expect(distribution(Array.from({ length: 20 }, (_, i) => i + 1))).toEqual({ median: 10.5, p95: 19 })
})

it("measures startup separately and leaves reused frames out of throughput", () => {
  const spent = unspent(4)
  expect(cadence({ spent }, 100)).toBeUndefined()
  spent.waitMs.set([1, 2, -1, 3])
  expect(cadence({ spent, firstDrawMs: 50, lastDrawMs: 150 }, 100)).toEqual({ firstFrameMs: 150, sustainedFps: 20 })
})

it("combines samples for a function reached from different CPU stacks", () => {
  const callFrame = { functionName: "bell", lineNumber: 3, url: "score.ts" }
  const profile = hotSpots({
    nodes: [
      { id: 1, callFrame },
      { id: 2, callFrame },
    ],
    samples: [1, 2, 1],
    timeDeltas: [250, 250, 500],
  })
  expect(profile.functions).toEqual([{ name: "bell", file: "score.ts", line: 4, samples: 3, selfMs: 1 }])
  expect(profile.files).toEqual([{ file: "score.ts", selfMs: 1 }])
})
