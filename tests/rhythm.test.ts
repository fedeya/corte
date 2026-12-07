import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Stream } from "effect"
import { Moment } from "corte-video"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as Grid from "../packages/core/src/internal/grid.ts"
import * as Rhythm from "../packages/cli/src/reading/rhythm.ts"
import { services } from "./support.ts"

const cli = fileURLToPath(new URL("../packages/cli/src/cli.ts", import.meta.url))
const root = fileURLToPath(new URL("..", import.meta.url))
const fixture = fileURLToPath(new URL("./fixtures/rhythm.ts", import.meta.url))

/** Runs corte in `cwd`: its JSON answer, and how it exited. */
const corte = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const child = yield* spawner.spawn(
    ChildProcess.make(process.execPath, [cli, ...args, "--json"], { cwd, stdin: "ignore", stderr: "ignore" }),
  )
  const out = yield* child.stdout.pipe(Stream.decodeText(), Stream.mkString)
  const code = yield* child.exitCode
  const answer: unknown = JSON.parse(out.trim().split("\n").at(-1) ?? "null")
  return { answer, code: Number(code) }
}, Effect.scoped)

describe("the beat grid", () => {
  it("lists every line placeOf places, through a change of tempo", () => {
    const at = (seconds: number) => Moment.fromFlicksUnsafe(Math.round(seconds * Moment.flicksPerSecond))
    const changes = [
      { at: at(0), bpm: 120, beatsPerBar: 4 },
      // A change between two lines: the beat before it ends there, short, and a bar starts with it.
      { at: at(2.2), bpm: 90, beatsPerBar: 3 },
    ]
    const lines = Grid.linesOf(changes, at(5).flicks)
    expect(lines.map(({ flicks }) => Number((flicks / Moment.flicksPerSecond).toFixed(4)))).toEqual([
      0, 0.5, 1, 1.5, 2, 2.2, 2.8667, 3.5333, 4.2, 4.8667,
    ])
    expect(lines.map(({ downbeat }) => downbeat)).toEqual([
      true,
      false,
      false,
      false,
      true,
      true,
      false,
      false,
      true,
      false,
    ])
    // Each is the line placeOf gives a moment on it.
    for (const line of lines) expect(Grid.placeOf(changes, line.flicks)?.line).toBe(line.flicks)
  })
})

describe("the rhythm", () => {
  const still = (frames: number) => ({
    luma: new Float32Array(frames).fill(0.5),
    change: new Float32Array(frames),
    activity: new Float32Array(frames),
    dark: new Float32Array(frames),
    moved: new Float32Array(frames),
  })

  it("flags flashing past three a second, and not a single flash", () => {
    const frames = 60
    const picture = still(frames)
    // Black and white every three frames for the first second; one flash in the second.
    for (let frame = 0; frame < 30; frame++) picture.luma[frame] = Math.floor(frame / 3) % 2 === 0 ? 0 : 1
    picture.luma[45] = 1
    for (let frame = 1; frame < frames; frame++) {
      const step = Math.abs((picture.luma[frame] ?? 0) - (picture.luma[frame - 1] ?? 0))
      picture.change[frame] = step
      picture.moved[frame] = step > 0 ? 1 : 0
    }
    const report = Rhythm.report(
      { fps: 30, frames, shots: [{ name: "Strobe", startFrame: 0, frames }], beats: [], tempo: [] },
      picture,
      undefined,
    )
    expect(report.flags.filter(({ kind }) => kind === "flashing").map(({ frame }) => frame)).toEqual([6])
  })

  it("counts a planned cut the picture doesn't show as soft, and one into a blend as meant", () => {
    const frames = 90
    const picture = still(frames)
    for (let frame = 1; frame < frames; frame++) {
      picture.change[frame] = 0.002
      picture.moved[frame] = 0.01
    }
    const report = Rhythm.report(
      {
        fps: 30,
        frames,
        shots: [
          { name: "A", startFrame: 0, frames: 30 },
          { name: "B", startFrame: 30, frames: 30 },
          { name: "C", startFrame: 60, frames: 30, blend: { kind: "fade", startFrame: 52, frames: 16 } },
        ],
        beats: [],
        tempo: [],
      },
      picture,
      undefined,
    )
    expect(report.flags.map(({ kind, frame }) => [kind, frame])).toEqual([["softCut", 30]])
  })
})

describe("corte rhythm", () => {
  it.live(
    "reads the film's cuts and beats and the render's picture and sound, and flags what's off",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const rendered = yield* corte(folder, ["render", fixture, "--output", "film.mp4"])
        expect(rendered.code).toBe(0)

        const read = yield* corte(folder, ["rhythm", fixture, "film.mp4", "--output", "rhythm.png"])
        expect(read.code).toBe(0)
        expect(read.answer).toMatchObject({
          ok: true,
          fps: 30,
          frames: 270,
          // Where each shot after the first starts: the film's own cuts, not a detector's.
          cuts: [60, 180, 198, 240],
          tempo: [{ seconds: 0, bpm: 120, beatsPerBar: 4 }],
          // Three cuts on the beat's frame, the fourth 3 frames after it.
          cutsOnBeats: { count: 4, on: 0.75, offsets: [0, 0, 3, 0] },
          sound: { loudness: expect.closeTo(-18.6, 0) },
          picture: { output: "rhythm.png", format: "png" },
          // The flags the film was made to raise, in order, and none for the flashes on the beat.
          flags: [
            { kind: "static", frame: 60 },
            { kind: "silence", frame: 63 },
            { kind: "drop", frame: 138 },
            { kind: "black", frame: 180 },
            { kind: "offBeat", frame: 198 },
            { kind: "softCut", frame: 240 },
          ],
        })
        expect(yield* fs.exists(`${folder}/rhythm.png`)).toBe(true)

        // A render of another part of the film is refused, with the render to make.
        const part = yield* corte(folder, ["render", fixture, "--output", "part.mp4", "--range", "0:90"])
        expect(part.code).toBe(0)
        const wrong = yield* corte(folder, ["rhythm", fixture, "part.mp4"])
        expect(wrong.code).not.toBe(0)
        expect(wrong.answer).toMatchObject({
          ok: false,
          code: "render_mismatch_error",
          next: expect.stringMatching(/^corte render \S*fixtures\/rhythm\.ts --output part\.mp4$/),
        })
        const ranged = yield* corte(folder, ["rhythm", fixture, "part.mp4", "--range", "0:90"])
        expect(ranged.answer).toMatchObject({ ok: true, frames: 90, cuts: [60] })
      }).pipe(Effect.provide(services)),
    120_000,
  )
})
