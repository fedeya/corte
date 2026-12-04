import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { checkVideo } from "../benchmarks/agents/check.ts"
import { writeReference } from "../benchmarks/agents/fixtures.ts"
import { specOf } from "../benchmarks/agents/spec.ts"

// The pilot's checker, held to films ffmpeg makes from the briefs' own numbers.
describe("the agent pilot's checker", () => {
  it("derives the briefs' times from the lengths of their sounds", () => {
    const dialogue = specOf("dialogue", "revision")
    expect(dialogue.shots).toEqual([
      { colour: "red", from: 0 },
      { colour: "yellow", from: 3 },
      { colour: "blue", from: 4 },
      { colour: "green", from: 6.4 },
    ])
    expect(dialogue.duration).toBe(10.1)
    const beat = specOf("beat", "revision")
    expect(beat.shots.map(({ colour, from }) => [colour, from])).toEqual([
      ["red", 0],
      ["green", 2.4],
      ["blue", 4.8],
      ["yellow", 7.2],
    ])
    expect(beat.sounds).toContainEqual({ file: "hit.wav", at: 2.4 })
  })

  it.effect(
    "passes a film that does what each brief asks, and fails one cut three frames late",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const directory = yield* fs.makeTempDirectoryScoped()
        for (const brief of ["dialogue", "beat"] as const) {
          for (const version of ["initial", "revision"] as const) {
            const film = path.join(directory, `${brief}-${version}.mp4`)
            yield* writeReference(brief, version, film)
            const report = yield* checkVideo(brief, version, film)
            expect(report.assertions.filter(({ pass }) => !pass)).toEqual([])
          }
        }
        const late = path.join(directory, "late.mp4")
        yield* writeReference("dialogue", "initial", late, 0.1)
        const report = yield* checkVideo("dialogue", "initial", late)
        expect(report.passed).toBe(false)
        expect(report.assertions.filter(({ pass }) => !pass).map(({ name }) => name)).toEqual(
          expect.arrayContaining(["cut to blue", "cut to green", "square 1", "660 Hz 1", "990 Hz 1"]),
        )
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    60_000,
  )
})
