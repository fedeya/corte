import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Stream } from "effect"
import { Film, Moment } from "corte-video"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as Grid from "../../core/src/time/beats.ts"
import * as Rhythm from "../src/reading/rhythm.ts"
import { services } from "../../../tests/support.ts"

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
const root = fileURLToPath(new URL("../../..", import.meta.url))
const fixture = fileURLToPath(new URL("./fixtures/rhythm.ts", import.meta.url))

/** Runs corte in `cwd`: its JSON answer, and how it exited. */
const corte = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const child = yield* spawner.spawn(
    ChildProcess.make(process.execPath, [cli, ...args, "--json"], {
      cwd,
      stdin: "ignore",
      stderr: "ignore",
      extendEnv: true,
      env: { CORTE_CACHE: `${cwd}/.cache` },
    }),
  )
  const out = yield* child.stdout.pipe(Stream.decodeText(), Stream.mkString)
  const code = yield* child.exitCode
  const answer: unknown = JSON.parse(out)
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
    quarters: new Float32Array(frames * Rhythm.areas).fill(0.5),
  })

  /** A gray picture with `luma` at each frame, every quarter as gray, changing as much as it steps. */
  const lit = (luma: ReadonlyArray<number>) => {
    const picture = still(luma.length)
    picture.luma.set(luma)
    for (const [frame, level] of luma.entries()) {
      picture.quarters.fill(level, frame * Rhythm.areas, (frame + 1) * Rhythm.areas)
    }
    for (let frame = 1; frame < luma.length; frame++) {
      const step = Math.abs((luma[frame] ?? 0) - (luma[frame - 1] ?? 0))
      picture.change[frame] = step
      picture.moved[frame] = step > 0 ? 1 : 0
    }
    return picture
  }
  const flashed = (picture: Rhythm.Picture) =>
    Rhythm.report(
      {
        fps: 30,
        frames: picture.luma.length,
        shots: [{ key: "Strobe", startFrame: 0, frames: picture.luma.length }],
        blends: [],
        beats: [],
        tempo: [],
      },
      picture,
      undefined,
    ).flags.filter(({ code }) => code === "flashing")
  const flashing = (luma: ReadonlyArray<number>) => flashed(lit(luma)).map(({ frame }) => frame)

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

  it("flags flashing in a quarter of the picture whose whole holds its gray", () => {
    // The left half and the right half swap black and white every three frames: the mean holds.
    const picture = still(60)
    for (let frame = 0; frame < 60; frame++) {
      const left = frame < 30 ? Math.floor(frame / 3) % 2 : 0
      for (let area = 0; area < Rhythm.areas; area++) {
        // Quarters at three places across: the left one is all left half, the middle one half each.
        const across = area % 3
        picture.quarters[frame * Rhythm.areas + area] = across === 0 ? left : across === 2 ? 1 - left : 0.5
      }
    }
    for (let frame = 1; frame < 30; frame++) picture.change[frame] = frame % 3 === 0 ? 1 : 0
    const flags = flashed(picture)
    expect(flags.map(({ frame }) => frame)).toEqual([3])
    expect(flags[0]?.message).toContain("in a quarter of the picture")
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
          { key: "A", startFrame: 0, frames: 30 },
          { key: "B", startFrame: 30, frames: 30 },
          { key: "C", startFrame: 60, frames: 30, enters: "fade" },
        ],
        blends: [{ startFrame: 52, frames: 16 }],
        beats: [],
        tempo: [],
      },
      picture,
      undefined,
    )
    expect(report.flags.map(({ code, frame }) => [code, frame])).toEqual([["soft_cut", 30]])
  })

  it("counts only the shots a stretch shows whole in their lengths", () => {
    // 20 frames from 50 of a film cut at 60: the end of a 60-frame shot and the start of a long one.
    const fps = Moment.FrameRate.make(30)
    const shots: Rhythm.Planned["shots"] = [
      { key: "A", startFrame: Film.FrameIndex.make(0), durationInFrames: 60 },
      { key: "B", startFrame: Film.FrameIndex.make(60), durationInFrames: 120 },
      { key: "C", startFrame: Film.FrameIndex.make(180), durationInFrames: 2 },
    ]
    const plan = Rhythm.planFor({ fps, shots, tempo: [], end: 0 }, { start: 50, frames: 20 })
    expect(plan.shots).toEqual([
      { key: "A", startFrame: 0, frames: 10, partial: true },
      { key: "B", startFrame: 10, frames: 10, partial: true },
    ])
    const report = Rhythm.report(plan, still(20), undefined)
    // No shot is whole, so the lengths are what it shows; none is flagged as a flash for being cut short.
    expect(report.shots).toMatchObject({ count: 2, median: 0.33 })
    expect(report.flags.filter(({ code }) => code === "flash_shot")).toEqual([])
    // Over the whole film, only C is that short.
    const whole = Rhythm.report(
      Rhythm.planFor({ fps, shots, tempo: [], end: 0 }, { start: 0, frames: 182 }),
      still(182),
      undefined,
    )
    expect(whole.flags.filter(({ code }) => code === "flash_shot").map(({ frame }) => frame)).toEqual([180])
  })

  it("keeps every number a number on a frame of silence", () => {
    const silent = [new Float32Array(1600), new Float32Array(1600)]
    const one = Rhythm.report(
      { fps: 30, frames: 1, shots: [{ key: "A", startFrame: 0, frames: 1 }], blends: [], beats: [], tempo: [] },
      still(1),
      silent,
    )
    expect(JSON.stringify(one)).not.toMatch(/null|NaN|Infinity/)
    expect(one.sound).toBeUndefined()
    // A second of it: measured, as silence.
    const second = Rhythm.report(
      { fps: 30, frames: 30, shots: [{ key: "A", startFrame: 0, frames: 30 }], blends: [], beats: [], tempo: [] },
      still(30),
      [new Float32Array(48_000), new Float32Array(48_000)],
    )
    expect(second.sound).toMatchObject({ loudness: -70, truePeak: -100 })
    expect(JSON.stringify(second)).not.toMatch(/null|NaN|Infinity/)
  })

  it("points to a true peak at the frame where the decoded samples peak", () => {
    const samples = new Float32Array(48_000)
    samples.set([0.8, 0.8, -0.8, -0.8], 32_100)
    const measured = Rhythm.report(
      { fps: 30, frames: 30, shots: [{ key: "A", startFrame: 0, frames: 30 }], blends: [], beats: [], tempo: [] },
      still(30),
      [samples],
    )
    expect(measured.sound?.peakFrame).toBe(20)
    expect(measured.flags).toContainEqual(expect.objectContaining({ code: "true_peak", frame: 20 }))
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
      const shots: Array<Rhythm.Planned["shots"][number]> = []
      let at = 0
      for (let index = 0; index < draw(1, 6); index++) {
        const length = draw(8, 40)
        const blend = index > 0 && next() < 0.4 ? 2 * draw(1, 3) : 0
        shots.push({
          key: `S${index}`,
          startFrame: Film.FrameIndex.make(at),
          durationInFrames: length,
          ...(blend === 0
            ? {}
            : {
                transition: { name: "fade", startFrame: Film.FrameIndex.make(at - blend / 2), durationInFrames: blend },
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
      const film = { fps, shots, tempo, end: moment(total).flicks }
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
  it.live("places a delayed track on the picture's clock in both rhythm and listen", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const folder = yield* fs.makeTempDirectoryScoped()
      const made = yield* spawner.exitCode(
        ChildProcess.make(
          "ffmpeg",
          [
            "-v",
            "error",
            "-nostdin",
            "-f",
            "lavfi",
            "-i",
            "color=s=64x64:r=30:d=9",
            "-itsoffset",
            "2",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=880:sample_rate=44100:duration=1",
            "-c:v",
            "libx264",
            "-c:a",
            "pcm_s16le",
            "late.mov",
          ],
          { cwd: folder },
        ),
      )
      expect(made).toBe(0)
      const rhythm = yield* corte(folder, ["rhythm", fixture, "late.mov"])
      expect(rhythm.answer).toMatchObject({
        ok: true,
        identity: { status: "unverified" },
        sound: { onsets: expect.arrayContaining([60]) },
        flags: expect.arrayContaining([expect.objectContaining({ code: "silence", frame: 90 })]),
      })
      const before = yield* corte(folder, ["listen", "late.mov", "--range", "0:60"])
      expect(before.answer).toMatchObject({ ok: true, loudness: "-Infinity" })
    }).pipe(Effect.provide(services)),
  )

  it.live(
    "ties a render to its edit and keeps the last good movie on failure",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const source = [
          'import { Console, Effect, Schema } from "effect"',
          'import { Film, Video } from "corte-video"',
          'import { color } from "./color.ts"',
          'const Card = Video.view({ name: "Card", view: (h) => {',
          '  if (color === "broken") throw new Error("Broken revision")',
          "  return h.group.style({fill: color})",
          "}})",
          'const Dark = Video.view({ name: "Dark", view: (h) => h.group.style({fill:"#000000"}) })',
          "export default Film.entry(Film.make({ video: {width: 40, height: 20, fps: 10},",
          "  props: Schema.Struct({title: Schema.String}),",
          "  timeline: () => Effect.gen(function* () {",
          '    yield* Console.log("Editing the film")',
          '    yield* Film.shot(Card, {length: "1 second"})',
          '    yield* Film.shot(Dark, {length: "1 second"})',
          "  })",
          "}))",
        ].join("\n")
        const color = (value: string) => fs.writeFileString(`${folder}/color.ts`, `export const color = "${value}"`)
        yield* fs.writeFileString(`${folder}/Film.ts`, source)
        yield* color("#FFFFFF")
        const run = (action: string, shot = "Card", title = "one") =>
          corte(folder, [
            action,
            "Film.ts",
            ...(action === "render" ? ["--output"] : []),
            "clip.mp4",
            "--shot",
            shot,
            "--input",
            JSON.stringify({ title }),
          ])
        expect((yield* run("render")).answer).toMatchObject({ ok: true })
        const path = `${folder}/clip.mp4`
        const original = yield* fs.readFile(path)
        expect((yield* run("rhythm")).answer).toMatchObject({ identity: { status: "matched" } })
        for (const mismatch of [yield* run("rhythm", "Dark"), yield* run("rhythm", "Card", "two")]) {
          expect(mismatch.answer).toMatchObject({ ok: false, code: "render_mismatch_error" })
        }
        yield* color("#FF0000")
        expect((yield* run("rhythm")).answer).toMatchObject({ ok: false, code: "render_mismatch_error" })
        yield* color("broken")
        expect((yield* run("render")).answer).toMatchObject({ ok: false, output: path })
        expect(yield* fs.readFile(path)).toEqual(original)
        yield* color("#FFFFFF")
        // Restoring the identical source does not turn the failed attempt into a success.
        expect((yield* run("rhythm")).answer).toMatchObject({
          ok: false,
          message: expect.stringContaining("did not finish"),
        })
        expect((yield* run("render", "Dark")).answer).toMatchObject({ ok: true })
        yield* fs.writeFile(path, original)
        expect((yield* run("rhythm", "Dark")).answer).toMatchObject({
          ok: false,
          message: expect.stringContaining("contents changed"),
        })
      }).pipe(Effect.provide(services)),
    120_000,
  )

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
          identity: { status: "matched" },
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
          // The last kick ends at 1.75 s, frame 52.5: the drop is flagged where the sound stops, to
          // the 100 ms loudness is read in, not where the window it stopped in ends.
          flags: [
            { code: "drop", frame: 54 },
            { code: "static", frame: 60 },
            { code: "silence", frame: 63 },
            { code: "black", frame: 180 },
            { code: "off_beat", frame: 198 },
            { code: "soft_cut", frame: 240 },
          ],
          startFrame: 0,
          durationInFrames: 270,
        })
        expect(JSON.stringify(read.answer)).not.toMatch(/null/)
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
        expect(ranged.answer).toMatchObject({ ok: true, frames: 90, cuts: [60], startFrame: 0, durationInFrames: 90 })
        const shifted = yield* corte(folder, ["rhythm", fixture, "part.mp4", "--range", "90:180"])
        expect(shifted.answer).toMatchObject({
          ok: false,
          code: "render_mismatch_error",
          message: expect.stringContaining("[90, 180)"),
          next: expect.stringContaining("--range 90:180"),
        })
        // The whole film read as a part is read whole, and not rendered over with the part.
        const asPart = yield* corte(folder, ["rhythm", fixture, "film.mp4", "--range", "0:90"])
        expect(asPart.answer).toMatchObject({
          ok: false,
          code: "render_mismatch_error",
          next: expect.stringMatching(/^corte rhythm \S*fixtures\/rhythm\.ts film\.mp4$/),
        })
        // A name with a space is quoted, so the command runs as given.
        yield* fs.copyFile(`${folder}/part.mp4`, `${folder}/a part.mp4`)
        const spaced = yield* corte(folder, ["rhythm", fixture, "a part.mp4"])
        expect(spaced.answer).toMatchObject({ next: expect.stringMatching(/ --output 'a part\.mp4'$/) })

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
