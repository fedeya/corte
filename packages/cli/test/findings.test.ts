import { Effect, Stdio } from "effect"
import { describe, expect, it } from "vitest"
import * as Findings from "../src/reading/findings.ts"
import * as Report from "../src/terminal/report.ts"
import * as Screen from "../src/terminal/screen.ts"

// A render of 100 frames in two shots, `Light` then `Heavy`, in one process: each frame's wait, CPU
// and memory as `costs` gives them for its place.
const renderOf = (costs: (index: number) => { readonly wait: number; readonly cpu: number; readonly rss: number }) => {
  const count = 100
  const shots = [
    { name: "Light", from: 0, to: 20 },
    { name: "Heavy", from: 20, to: count },
  ]
  const spent = Screen.unspent(count)
  for (let index = 0; index < count; index++) {
    const { wait, cpu, rss } = costs(index)
    spent.sceneMs[index] = 1
    spent.rasterMs[index] = wait
    spent.waitMs[index] = wait
    spent.cpuMs[index] = cpu
    spent.rssMiB[index] = rss
  }
  const lanes = [{ from: 0, to: count, done: count, head: count - 1, picture: undefined, lastAt: 0, lastCpuMs: 0 }]
  return { offset: 0, count, shots, spent, lanes }
}

const factsOf = (render: ReturnType<typeof renderOf>, more: Partial<Findings.Facts> = {}): Findings.Facts => ({
  again: "corte render Film.ts --range 0:100 --output out/film.mp4 --processes 8",
  frame: ["corte", "frame", "Film.ts"],
  processes: 1,
  splits: true,
  cores: 16,
  milliseconds: 60_000,
  prepareMs: 500,
  prepareParts: [],
  breakdown: Screen.breakdown(render),
  render,
  ...more,
})

// Heavy's frames take 600 ms each with one core busy; Light's 20 ms, with eight.
const oneThread = renderOf((index) =>
  index < 20 ? { wait: 20, cpu: 160, rss: 800 } : { wait: 600, cpu: 600, rss: 800 },
)

describe("what a render's measures show", () => {
  it("names a shot that keeps about one core busy, and the command that draws it in processes", () => {
    const [found] = Findings.findings(factsOf(oneThread))
    expect(found?.code).toBe("one_thread")
    expect(found?.message).toMatch(/^Heavy took 99% of the drawing and kept 1\.0 of 16 cores busy/)
    expect(found?.next).toBe("corte render Film.ts --range 0:100 --output out/film.mp4 --processes 8")
  })

  it("says nothing of one thread for a render already in processes, a GIF, or on a machine of few cores", () => {
    const codes = (more: Partial<Findings.Facts>) =>
      Findings.findings(factsOf(oneThread, more)).map((each) => each.code)
    expect(codes({ processes: 4 })).not.toContain("one_thread")
    expect(codes({ cores: 2 })).not.toContain("one_thread")
    // A GIF renders in one process whatever it's given.
    expect(codes({ splits: false })).not.toContain("one_thread")
  })

  it("tells what the slowest shot's slowest frame took alone, and how to measure it again", () => {
    const facts = factsOf(oneThread, {
      alone: {
        frame: 61,
        shot: "Heavy",
        took: {
          sceneMs: 1,
          rasterMs: 590,
          parts: [{ kind: "source", name: "Rain", ms: 560 }],
          gpu: { worlds: [], untimed: 0 },
          runs: 3,
        },
      },
    })
    const found = Findings.findings(facts)
    expect(found[0]?.message).toContain("most of it source Rain")
    const slow = found.find((each) => each.code === "slow_frame")
    expect(slow?.message).toBe(
      "Frame 61, the slowest of Heavy, takes 591ms alone: building 1.0ms, drawing 590ms (source Rain 560ms). Measure it again after a change",
    )
    expect(slow?.next).toBe("corte frame Film.ts --at 61 --output frame.png --measure")
  })

  it("chooses the slowest shot that took a share of the drawing worth a word, and its slowest frame", () => {
    const chosen = Findings.frameToMeasure(Screen.breakdown(oneThread))
    expect(chosen?.shot.name).toBe("Heavy")
    expect(chosen?.frame).toBeGreaterThanOrEqual(20)
  })

  it("weighs measuring a frame again by what that frame took, not its shot's average", () => {
    // One frame of a minute among cheap ones: the shot's average is small, that frame isn't.
    const outlier = renderOf((index) =>
      index === 50 ? { wait: 60_000, cpu: 60_000, rss: 800 } : { wait: 20, cpu: 20, rss: 800 },
    )
    outlier.spent.rasterMs[50] = 60_000
    const chosen = Findings.frameToMeasure(Screen.breakdown(outlier))
    expect(chosen?.frame).toBe(50)
    expect(chosen?.ms).toBe(60_001)
  })

  it("measures the frame again for the same film, its input and nest, each word quoted", () => {
    const facts = factsOf(oneThread, {
      frame: ["corte", "frame", "films/My Film.ts", "--input", "props.json", "--nest", "replay"],
      alone: {
        frame: 61,
        shot: "Heavy",
        took: { sceneMs: 1, rasterMs: 590, parts: [], gpu: { worlds: [], untimed: 0 }, runs: 3 },
      },
    })
    const slow = Findings.findings(facts).find((each) => each.code === "slow_frame")
    expect(slow?.next).toBe(
      "corte frame 'films/My Film.ts' --input props.json --nest replay --at 61 --output frame.png --measure",
    )
  })

  it("renders again as the render was typed, in processes, quoted", () =>
    Effect.gen(function* () {
      const typed = ["render", "films/My Film.ts", "--input", "props.json", "--output", "out/a b.mp4", "--json"]
      const said = (values: Readonly<Record<string, string>>, args: ReadonlyArray<string>) =>
        Report.again(values).pipe(Effect.provide(Stdio.layerTest({ args: Effect.succeed(args) })))
      expect(yield* said({ "--processes": "8" }, typed)).toBe(
        "corte render 'films/My Film.ts' --input props.json --output 'out/a b.mp4' --json --processes 8",
      )
      // Given already, in its place.
      expect(yield* said({ "--processes": "8" }, [...typed.slice(0, 2), "--processes=2"])).toBe(
        "corte render 'films/My Film.ts' --processes 8",
      )
    }).pipe(Effect.runPromise))

  it("notices memory that grows frame after frame, and leaves alone memory that holds", () => {
    const growing = renderOf((index) => ({ wait: 50, cpu: 400, rss: 800 + index * 12 }))
    const found = Findings.findings(factsOf(growing)).find((each) => each.code === "memory_grows")
    expect(found?.message).toMatch(
      /^Memory grew 600 MiB over the last 50 frames a process drew, 12\.0 MiB a frame, in Heavy/,
    )
    const holding = renderOf((index) => ({ wait: 50, cpu: 400, rss: 800 + (index % 3) }))
    expect(Findings.findings(factsOf(holding)).map((each) => each.code)).not.toContain("memory_grows")
  })

  it("says when preparing took much of the render, and what most of it was", () => {
    const found = Findings.findings(
      factsOf(oneThread, {
        milliseconds: 10_000,
        prepareMs: 6000,
        prepareParts: [{ kind: "voices", name: "kokoro", ms: 5200 }],
      }),
    ).find((each) => each.code === "preparing")
    expect(found?.message).toBe("Preparing took 6.00s of the render's 10.0s, most of it voices kokoro (5.20s)")
  })

  it("finds nothing in a render that uses the machine and holds its memory", () => {
    const healthy = renderOf(() => ({ wait: 20, cpu: 200, rss: 800 }))
    expect(Findings.findings(factsOf(healthy))).toEqual([])
  })
})
