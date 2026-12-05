import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { checkVideo } from "../benchmarks/agents/check.ts"
import { type Faults, writeReference } from "../benchmarks/agents/fixtures.ts"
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
    "passes a film that does what each brief asks, and fails one with a cut late, a square too big, a hum, a ringing hit or a cut one, shots coloured only round the edge, shots too dark, or sound that plays on past the picture",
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
        // What each fault fails, and only that.
        const failed = Effect.fnUntraced(function* (brief: "dialogue" | "beat", name: string, faults: Faults) {
          const film = path.join(directory, `${name}.mp4`)
          yield* writeReference(brief, "initial", film, faults)
          const report = yield* checkVideo(brief, "initial", film)
          return report.assertions.filter(({ pass }) => !pass).map(({ name }) => name)
        })
        expect(yield* failed("dialogue", "late", { shift: 0.1 })).toEqual(
          expect.arrayContaining(["cut to blue", "cut to green", "square 1", "660 Hz 1", "990 Hz 1"]),
        )
        // A white rectangle of the wrong size at the right times.
        expect(yield* failed("dialogue", "wide", { square: { width: 560, height: 280 } })).toEqual([
          "shots fill the frame",
          "square's size",
          "squares",
          "square 1",
        ])
        // A hum under the lines, heard in their pauses.
        expect(yield* failed("dialogue", "hum", { extra: 100 })).toEqual(["nothing else heard"])
        // A hit that rings on for 3 s: past its own end, and where the brief is silent.
        expect(yield* failed("beat", "ringing", { ringing: { file: "hit.wav", seconds: 3 } })).toEqual([
          "3000 Hz 1",
          "nothing else heard",
        ])
        // Each shot's colour only round the edge, black inside, the square where it should be.
        expect(yield* failed("dialogue", "hollow", { hollow: true })).toEqual(["shots fill the frame"])
        // Each shot a darker colour than the brief's: #8C0000 for red.
        expect(yield* failed("dialogue", "dim", { dim: true })).toEqual(["shot order", "cut to blue", "cut to green"])
        // The right picture, with sound padded with silence to 20 s.
        expect(yield* failed("dialogue", "padded", { padded: 20 })).toEqual(["length"])
        // A hit cut off after 30 ms of its 100.
        expect(yield* failed("beat", "cut", { cut: { file: "hit.wav", seconds: 0.03 } })).toEqual(["3000 Hz 1"])
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    240_000,
  )
})
