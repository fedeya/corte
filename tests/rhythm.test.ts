import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Stream } from "effect"
import { Composition, Moment } from "corte-video"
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

  /** A gray picture with `luma` at each frame, changing as much as it steps. */
  const lit = (luma: ReadonlyArray<number>) => {
    const picture = still(luma.length)
    picture.luma.set(luma)
    for (let frame = 1; frame < luma.length; frame++) {
      const step = Math.abs((luma[frame] ?? 0) - (luma[frame - 1] ?? 0))
      picture.change[frame] = step
      picture.moved[frame] = step > 0 ? 1 : 0
    }
    return picture
  }
  const flashing = (luma: ReadonlyArray<number>) =>
    Rhythm.report(
      {
        fps: 30,
        frames: luma.length,
        shots: [{ name: "Strobe", startFrame: 0, frames: luma.length }],
        blends: [],
        beats: [],
        tempo: [],
      },
      lit(luma),
      undefined,
    )
      .flags.filter(({ kind }) => kind === "flashing")
      .map(({ frame }) => frame)

  it("counts a pulse up and back down as one flash, and flags more than three in a second", () => {
    // Black and white every three frames for the first second: five flashes, from frame 3.
    const strobe = Array.from({ length: 60 }, (_, frame) => (frame < 30 ? Math.floor(frame / 3) % 2 : 0.5))
    expect(flashing(strobe)).toEqual([3])
    // Three white pulses of two frames in a second over black: three flashes, which is allowed.
    const pulses = Array.from({ length: 60 }, (_, frame) => ([3, 4, 11, 12, 19, 20].includes(frame) ? 1 : 0))
    expect(flashing(pulses)).toEqual([])
    // A fourth makes it more than three.
    const four = Array.from({ length: 60 }, (_, frame) => ([3, 4, 11, 12, 19, 20, 27, 28].includes(frame) ? 1 : 0))
    expect(flashing(four)).toEqual([3])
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
          { name: "C", startFrame: 60, frames: 30, enters: "fade" },
        ],
        blends: [{ startFrame: 52, frames: 16 }],
        beats: [],
        tempo: [],
      },
      picture,
      undefined,
    )
    expect(report.flags.map(({ kind, frame }) => [kind, frame])).toEqual([["softCut", 30]])
  })

  it("takes chance from the frames the lines lie near, bunched or spread", () => {
    // Onsets bunched at 30, 33 and 36 of 300 frames: 3 frames are on one, 9 within a frame of one.
    const bunched = Rhythm.align([100], [30, 33, 36], 300)
    expect(bunched).toMatchObject({ onByChance: 3 / 300, within1ByChance: 9 / 300, offsets: [64] })
    // A beat every 15 frames: one frame in 15 is on one.
    const grid = Rhythm.align(
      [30, 46],
      Array.from({ length: 20 }, (_, beat) => beat * 15),
      300,
    )
    expect(grid).toMatchObject({ onByChance: 20 / 300, within1ByChance: 59 / 300, on: 0.5, offsets: [0, 1] })
  })

  // A small random number generator, so a failing case is the same on every run.
  const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }

  it("plans a stretch of the film as the whole film plans those frames", () => {
    const fps = Moment.FrameRate.make(30)
    for (let run = 0; run < 200; run++) {
      const next = random(run + 1)
      const draw = (from: number, to: number) => from + Math.floor(next() * (to - from + 1))
      // Shots of 8 to 40 frames, some entering over a blend centred on their cut.
      const scenes: Array<Composition.SceneSpan> = []
      let at = 0
      for (let index = 0; index < draw(1, 6); index++) {
        const length = draw(8, 40)
        const blend = index > 0 && next() < 0.4 ? 2 * draw(1, 3) : 0
        scenes.push({
          name: `S${index}`,
          startFrame: Composition.FrameIndex.make(at),
          durationInFrames: length,
          ...(blend === 0
            ? {}
            : {
                transition: {
                  kind: "fade",
                  startFrame: Composition.FrameIndex.make(at - blend / 2),
                  durationInFrames: blend,
                },
              }),
        })
        at += length
      }
      const total = at
      const moment = (frame: number) => Moment.fromFlicksUnsafe(Math.round((frame / 30) * Moment.flicksPerSecond))
      const tempo = [
        { at: moment(0), bpm: draw(60, 180), beatsPerBar: 4 },
        ...Array.from({ length: draw(0, 3) }, () => ({
          at: moment(draw(1, total - 1)),
          bpm: draw(60, 180),
          beatsPerBar: draw(2, 5),
        })),
      ]
      const film = { fps, scenes, tempo, end: moment(total).flicks }
      const whole = Rhythm.planFor(film, { start: 0, frames: total })
      const start = draw(0, total - 1)
      const frames = draw(1, total - start)
      const part = Rhythm.planFor(film, { start, frames })
      const blended = (plan: Rhythm.Plan, frame: number) =>
        plan.blends.some((blend) => frame >= blend.startFrame && frame < blend.startFrame + blend.frames)
      const bpmAt = (plan: Rhythm.Plan, seconds: number) =>
        // Times are given to the microsecond.
        plan.tempo.filter((change) => change.seconds <= seconds + 1e-6).at(-1)?.bpm
      for (let frame = start; frame < start + frames; frame++) {
        expect(Rhythm.shotAt(part, frame - start)).toBe(Rhythm.shotAt(whole, frame))
        expect(blended(part, frame - start)).toBe(blended(whole, frame))
        expect(bpmAt(part, (frame - start) / 30)).toBe(bpmAt(whole, frame / 30))
      }
      // The cuts inside it, and how each enters; where it starts isn't one.
      expect(part.shots.slice(1).map((shot) => [shot.startFrame + start, shot.enters])).toEqual(
        whole.shots
          .slice(1)
          .filter((shot) => shot.startFrame > start && shot.startFrame < start + frames)
          .map((shot) => [shot.startFrame, shot.enters]),
      )
      expect(part.beats.map((beat) => [beat.frame + start, beat.downbeat])).toEqual(
        whole.beats
          .filter((beat) => beat.frame >= start && beat.frame < start + frames)
          .map((beat) => [beat.frame, beat.downbeat]),
      )
      // Every change it lists is in force inside it.
      expect(part.tempo.every((change) => change.seconds < frames / 30)).toBe(true)
    }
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

        // The same frames played at 25 fps: as many, but not at the film's times, the sound's.
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        const retimed = yield* spawner.exitCode(
          ChildProcess.make(
            "ffmpeg",
            ["-v", "error", "-y", "-i", "film.mp4", "-vf", "setpts=N/25/TB", "-r", "25", "-c:a", "copy", "slow.mp4"],
            { cwd: folder },
          ),
        )
        expect(retimed).toBe(0)
        const slow = yield* corte(folder, ["rhythm", fixture, "slow.mp4"])
        expect(slow.answer).toMatchObject({
          ok: false,
          code: "render_mismatch_error",
          message: expect.stringContaining("runs at 25 fps"),
        })
      }).pipe(Effect.provide(services)),
    120_000,
  )
})
