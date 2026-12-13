import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as Played from "../src/reading/played.ts"
import * as Rendered from "../src/reading/rendered.ts"
import { services } from "../../../tests/support.ts"

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
const root = fileURLToPath(new URL("../../..", import.meta.url))
// Nine seconds at 30 fps: a box flashing on kicks, a gray card, half a second of black, a slide.
const fixture = fileURLToPath(new URL("./fixtures/rhythm.ts", import.meta.url))

/** Runs corte in `cwd`: its JSON answer, and how it exited. */
const corte = Effect.fnUntraced(function* (
  cwd: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const child = yield* spawner.spawn(
    ChildProcess.make(process.execPath, [cli, ...args, "--json"], {
      cwd,
      stdin: "ignore",
      stderr: "ignore",
      env,
      extendEnv: true,
    }),
  )
  const out = yield* child.stdout.pipe(Stream.decodeText(), Stream.mkString)
  const code = yield* child.exitCode
  const answer: unknown = JSON.parse(out.trim().split("\n").at(-1) ?? "null")
  return { answer, code: Number(code) }
}, Effect.scoped)

const ffmpeg = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  return yield* spawner.exitCode(ChildProcess.make("ffmpeg", ["-v", "error", "-y", ...args], { cwd }))
})

/** A tone at `level` over `[from, to)` seconds, silence elsewhere, `seconds` long. */
const tones = (seconds: number, spans: ReadonlyArray<readonly [number, number]>, level = 0.5) => {
  const rate = 48_000
  const samples = new Float32Array(seconds * rate)
  for (const [from, to] of spans) {
    for (let index = Math.round(from * rate); index < Math.round(to * rate); index++) {
      samples[index] = level * Math.sin((2 * Math.PI * 440 * index) / rate)
    }
  }
  return samples
}

describe("a rendered file's sound, cut into what a model hears", () => {
  it("cuts it at its pauses, and hears nothing in silence", () => {
    const stretches = Rendered.stretchesOf(
      tones(6, [
        [1, 2],
        [3, 5],
      ]),
      48_000,
    )
    expect(stretches).toEqual([
      { from: 48_000, to: 96_000 },
      { from: 144_000, to: 240_000 },
    ])
    expect(Rendered.stretchesOf(new Float32Array(48_000), 48_000)).toEqual([])
  })

  it("hears stretches a breath apart as one, and drops a click", () => {
    const stretches = Rendered.stretchesOf(
      tones(6, [
        [1, 2],
        [2.2, 3],
        [4, 4.1],
      ]),
      48_000,
    )
    expect(stretches).toEqual([{ from: 48_000, to: 144_000 }])
  })

  it("cuts a stretch too long to hear at once where it's quietest", () => {
    const rate = 48_000
    const samples = tones(60, [[0, 60]])
    // A dip at 17 s, not quiet enough to be a pause.
    for (let index = 17 * rate; index < 17.1 * rate; index++) samples[index] = (samples[index] ?? 0) * 0.5
    const stretches = Rendered.stretchesOf(samples, rate)
    expect(stretches[0]).toEqual({ from: 0, to: 17 * rate })
    expect(stretches.at(-1)?.to).toBe(60 * rate)
    expect(stretches.every(({ from, to }) => to - from <= 25 * rate)).toBe(true)
    // Each starts where the one before ended.
    expect(stretches.slice(1).every(({ from }, index) => from === stretches[index]?.to)).toBe(true)
  })
})

describe("a rendered file", () => {
  it.live(
    "gives the frames asked for, by their place in the file, and listens to its sound",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const written = yield* corte(folder, ["render", fixture, "--output", "film.mp4"])
        expect(written.code).toBe(0)

        const rendered = yield* Rendered.open(`${folder}/film.mp4`)
        expect(rendered).toMatchObject({ width: 320, height: 180, fps: 30, frames: 270, hasSound: true })
        expect(rendered.end).toBeCloseTo(9, 6)
        const whole = yield* Rendered.listen(rendered, {})
        expect(written.answer).toMatchObject({ audio: { loudness: whole.loudness, truePeak: whole.truePeak } })
        const wav = yield* corte(folder, ["render", fixture, "--output", "mix.wav", "--loudness", "-23"])
        expect(wav.answer).toMatchObject({
          audio: { loudness: expect.closeTo(-23, 0), attenuationDb: 0, target: { loudness: -23 } },
        })

        // The gray card's last frame, the first black one, the slide's first, and black again.
        const size = { width: 32, height: 18 }
        const frames = yield* Played.stills(rendered.file, [180, 179, 198, 180], size)
        const corner = (rgba: Uint8Array | undefined) => Array.from(rgba?.subarray(0, 3) ?? [])
        const near = (got: ReadonlyArray<number>, want: ReadonlyArray<number>) =>
          got.every((value, index) => Math.abs(value - (want[index] ?? 0)) <= 6)
        expect(frames).toHaveLength(4)
        expect(near(corner(frames[0]), [0, 0, 0])).toBe(true)
        expect(near(corner(frames[1]), [128, 128, 128])).toBe(true)
        expect(near(corner(frames[2]), [0x20, 0x30, 0x40])).toBe(true)
        expect(corner(frames[3])).toEqual(corner(frames[0]))

        // Its words, phrase by phrase, from the frames each is heard over: each kick a stretch.
        const heard = yield* Rendered.listen(rendered, {
          span: { startFrame: 0, durationInFrames: 60 },
          transcribe: (sounds) => Effect.succeed(sounds.map((sound) => `${sound.samples.length}`)),
        })
        expect(heard.phrases?.length).toBeGreaterThan(0)
        expect(heard.phrases?.every(({ startFrame, endFrame }) => startFrame < endFrame && endFrame <= 60)).toBe(true)
        expect(heard.loudness).toBeLessThan(-10)
        expect(heard.warnings).toEqual([])
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.live(
    "finds seconds and timecodes at the frames' own times, when they come unevenly",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        // Two seconds of red at 30 fps, then two of blue at 10: 80 frames, though the header says
        // 30 a second throughout.
        const made = yield* ffmpeg(folder, [
          "-f",
          "lavfi",
          "-i",
          "color=c=red:s=64x36:r=30:d=2",
          "-f",
          "lavfi",
          "-i",
          "color=c=blue:s=64x36:r=10:d=2",
          "-f",
          "lavfi",
          "-i",
          "aevalsrc='between(t,3.04,3.06)*sin(2*PI*1000*t)':s=48000:d=4:c=stereo",
          "-ac",
          "2",
          "-c:a",
          "pcm_s16le",
          "-filter_complex",
          "[0][1]concat=n=2:v=1:a=0",
          "-fps_mode",
          "vfr",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "uneven.mkv",
        ])
        expect(made).toBe(0)
        const rendered = yield* Rendered.open(`${folder}/uneven.mkv`)
        expect(rendered.frames).toBe(80)
        const at = (text: string) =>
          Rendered.toFrame(
            rendered,
            text.endsWith("s")
              ? { _tag: "Seconds", seconds: Number(text.slice(0, -1)) }
              : {
                  _tag: "Timecode",
                  hours: 0,
                  minutes: 0,
                  seconds: Number(text.split(":")[2]),
                  frames: Number(text.split(":")[3]),
                },
          )
        // At the file's own times, not at 30 a second, which puts 3 s past its end, at frame 90.
        expect(yield* at("1s")).toBe(30)
        expect(yield* at("1.99s")).toBe(59)
        expect(yield* at("2s")).toBe(60)
        expect(yield* at("3s")).toBe(70)
        const heard = yield* Rendered.listen(rendered, { span: { startFrame: 60, durationInFrames: 20 } })
        expect(heard.warnings).toContainEqual({ frame: 70, message: expect.stringContaining("true peak") })
        expect(yield* at("00:00:03:00")).toBe(70)
        // Past the last frame's end, the picture has ended.
        expect(yield* at("4s")).toBe(80)
        expect(Rendered.label(rendered, 70)).toBe("00:00:03:00  ·  frame 70")
        expect(Rendered.label(rendered, 30)).toBe("00:00:01:00  ·  frame 30")
        // The frames the file decodes to, by the same count: the last red one, then blue.
        const frames = yield* Played.stills(rendered.file, [59, 60, 70], { width: 8, height: 4 })
        const red = (rgba: Uint8Array | undefined) => (rgba?.[0] ?? 0) > 200 && (rgba?.[2] ?? 255) < 60
        expect(frames.map(red)).toEqual([true, false, false])
        // A GIF whose last frame is held: frames at 0, 0.01 and 0.02 s, the last shown two seconds.
        const held = yield* ffmpeg(folder, [
          "-f",
          "lavfi",
          "-i",
          "color=c=red:s=32x32:r=0.5:d=6",
          "-vf",
          "settb=1/100,setpts=N*10",
          "-fps_mode",
          "passthrough",
          "held.gif",
        ])
        expect(held).toBe(0)
        const gif = yield* Rendered.open(`${folder}/held.gif`)
        expect(gif.frames).toBe(3)
        expect(gif.end).toBeCloseTo(2.02, 6)
        // Still on its last frame a second in, not past its end.
        expect(yield* Rendered.toFrame(gif, { _tag: "Seconds", seconds: 1 })).toBe(2)
        expect(yield* Rendered.toFrame(gif, { _tag: "Seconds", seconds: 2.02 })).toBe(3)

        // A span from 3 s, the span's sound from 3 s.
        expect(
          yield* Rendered.toSpan(rendered, {
            start: { _tag: "Seconds", seconds: 3 },
            end: { _tag: "Frame", index: 80 },
          }),
        ).toEqual({ startFrame: 70, durationInFrames: 10 })
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.live(
    "times the phrases a model hears from where they start in the file",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        // Six seconds at 30 fps, a tone from 1 s to 2 s and from 3 s to 5 s.
        const made = yield* ffmpeg(folder, [
          "-f",
          "lavfi",
          "-i",
          "color=c=black:s=64x64:r=30:d=6",
          "-f",
          "lavfi",
          "-i",
          "aevalsrc='(between(t,1,2)+between(t,3,5))*0.5*sin(2*PI*440*t)':s=48000:d=6",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-shortest",
          "tones.mp4",
        ])
        expect(made).toBe(0)
        const rendered = yield* Rendered.open(`${folder}/tones.mp4`)
        const heard = yield* Rendered.listen(rendered, {
          transcribe: (sounds) => Effect.succeed(sounds.map((_, index) => `phrase ${index + 1}`)),
        })
        expect(heard.phrases).toHaveLength(2)
        const [first, second] = heard.phrases ?? []
        expect(first?.text).toBe("phrase 1")
        expect(Math.abs((first?.startFrame ?? 0) - 30)).toBeLessThanOrEqual(1)
        expect(Math.abs((first?.endFrame ?? 0) - 60)).toBeLessThanOrEqual(2)
        expect(Math.abs((second?.startFrame ?? 0) - 90)).toBeLessThanOrEqual(1)
        expect(Math.abs((second?.endFrame ?? 0) - 150)).toBeLessThanOrEqual(2)

        // A span is listened to alone, its phrases in the file's frames.
        const later = yield* Rendered.listen(rendered, {
          span: { startFrame: 75, durationInFrames: 105 },
          transcribe: (sounds) => Effect.succeed(sounds.map(() => "later")),
        })
        expect(later.phrases).toHaveLength(1)
        expect(Math.abs((later.phrases?.[0]?.startFrame ?? 0) - 90)).toBeLessThanOrEqual(1)

        // Two seconds of picture and three of sound, a tone said after the picture ends: heard
        // over the last frame, at its sound's own time.
        const tail = yield* ffmpeg(folder, [
          "-f",
          "lavfi",
          "-i",
          "color=c=black:s=64x64:r=30:d=2",
          "-f",
          "lavfi",
          "-i",
          "aevalsrc='between(t,2.2,2.8)*0.5*sin(2*PI*440*t)':s=48000:d=3",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "tail.mp4",
        ])
        expect(tail).toBe(0)
        const shorter = yield* Rendered.open(`${folder}/tail.mp4`)
        expect(shorter.frames).toBe(60)
        const after = yield* Rendered.listen(shorter, {
          transcribe: (sounds) => Effect.succeed(sounds.map(() => "after")),
        })
        expect(after.phrases).toHaveLength(1)
        const [said] = after.phrases ?? []
        expect(said).toMatchObject({ startFrame: 59, endFrame: 60 })
        expect(Math.abs((said?.seconds ?? 0) - 2.2)).toBeLessThanOrEqual(0.06)
        expect(said?.timecode).toMatch(/^00:00:02:0[5-7]$/)

        // Four seconds of picture, and sound that starts two seconds in: a tone at its start is
        // heard two seconds into the file, and a span is measured over the sound it covers.
        const late = yield* ffmpeg(folder, [
          "-f",
          "lavfi",
          "-i",
          "color=c=black:s=64x64:r=30:d=4",
          "-itsoffset",
          "2",
          "-f",
          "lavfi",
          "-i",
          "aevalsrc='between(t,0,0.5)*0.5*sin(2*PI*440*t)':s=48000:d=1",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "late.mkv",
        ])
        expect(late).toBe(0)
        const delayed = yield* Rendered.open(`${folder}/late.mkv`)
        expect(delayed.hasSound).toBe(true)
        const opening = yield* Rendered.listen(delayed, {
          transcribe: (sounds) => Effect.succeed(sounds.map(() => "late")),
        })
        expect(opening.phrases).toHaveLength(1)
        expect(Math.abs((opening.phrases?.[0]?.startFrame ?? 0) - 60)).toBeLessThanOrEqual(1)
        expect(Math.abs((opening.phrases?.[0]?.seconds ?? 0) - 2)).toBeLessThanOrEqual(0.06)
        // Before the sound starts there's none, up to frame 59 (1.967 s), short of where any FFmpeg
        // starts it: from 1.979 s its priming may carry a trace of the tone. The next second has it.
        const before = yield* Rendered.listen(delayed, { span: { startFrame: 0, durationInFrames: 59 } })
        const during = yield* Rendered.listen(delayed, { span: { startFrame: 60, durationInFrames: 30 } })
        expect(before.loudness).toBe(Number.NEGATIVE_INFINITY)
        expect(during.loudness).toBeGreaterThan(-20)
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )
})

describe("corte strip and corte listen on a rendered file", () => {
  it.live(
    "lay out its frames, listen to it as delivered, and refuse what only a film has",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        expect((yield* corte(folder, ["render", fixture, "--output", "film.mp4"])).code).toBe(0)

        const sheet = yield* corte(folder, ["strip", "film.mp4", "--samples", "8", "--output", "sheet.png"])
        expect(sheet).toMatchObject({ code: 0, answer: { ok: true, output: `${folder}/sheet.png`, format: "png" } })
        expect(yield* fs.exists(`${folder}/sheet.png`)).toBe(true)

        const chosen = yield* corte(folder, [
          "strip",
          "film.mp4",
          "--frames",
          "0,1.5s,00:00:08:29",
          "--output",
          "chosen.webp",
        ])
        expect(chosen).toMatchObject({ code: 0, answer: { ok: true, format: "webp" } })

        const past = yield* corte(folder, ["strip", "film.mp4", "--frames", "270", "--output", "past.png"])
        expect(past.code).not.toBe(0)
        expect(past.answer).toMatchObject({
          ok: false,
          message: expect.stringContaining("Frame 270 is outside [0, 270)"),
        })

        // A Matroska file, whose header doesn't count its frames, with a second more sound than
        // picture: its frames are counted, not guessed from its length, so the last one is there.
        const longer = yield* ffmpeg(folder, [
          "-i",
          "film.mp4",
          "-f",
          "lavfi",
          "-i",
          "sine=f=440:d=10",
          "-map",
          "0:v",
          "-map",
          "1:a",
          "-c:v",
          "copy",
          "-c:a",
          "aac",
          "longer.mkv",
        ])
        expect(longer).toBe(0)
        expect((yield* Rendered.open(`${folder}/longer.mkv`)).frames).toBe(270)
        const mkv = yield* corte(folder, ["strip", "longer.mkv", "--samples", "4", "--output", "longer.png"])
        expect(mkv).toMatchObject({ code: 0, answer: { ok: true } })

        // An anamorphic video, 1440 by 1080 in pixels 4:3 wide: shown, and laid out, 16:9.
        const wide = yield* ffmpeg(folder, [
          "-f",
          "lavfi",
          "-i",
          "color=c=red:s=1440x1080:r=30:d=0.2",
          "-vf",
          "setsar=4/3",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "wide.mkv",
        ])
        expect(wide).toBe(0)
        expect(yield* Rendered.open(`${folder}/wide.mkv`)).toMatchObject({ width: 1920, height: 1080 })
        const sheetOfWide = yield* corte(folder, ["strip", "wide.mkv", "--samples", "1", "--output", "wide.png"])
        expect(sheetOfWide.code).toBe(0)
        // One tile: 480 by 270 and its label's 32, with an 8-pixel gutter round it.
        const png = yield* fs.readFile(`${folder}/wide.png`)
        const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
        expect([view.getUint32(16), view.getUint32(20)]).toEqual([480 + 16, 270 + 32 + 16])

        // A region of each frame, in the pixels the file is shown at: 40 by 30 is drawn 8 times larger.
        const part = yield* corte(folder, [
          "strip",
          "wide.mkv",
          "--samples",
          "1",
          "--focus",
          "40x30+1880+1050",
          "--output",
          "part.png",
        ])
        expect(part.code).toBe(0)
        const partPng = yield* fs.readFile(`${folder}/part.png`)
        const partView = new DataView(partPng.buffer, partPng.byteOffset, partPng.byteLength)
        expect([partView.getUint32(16), partView.getUint32(20)]).toEqual([480 + 16, 360 + 32 + 16])
        const offFile = yield* corte(folder, ["strip", "wide.mkv", "--focus", "40x30+1920+0", "--output", "off.png"])
        expect(offFile.answer).toMatchObject({
          ok: false,
          code: "region_error",
          message: expect.stringContaining("off the 1920×1080 frame"),
        })
        // A region cut to the pixel, though the file keeps its color at half size: a black line 1 px
        // wide at an odd x is there, and a region 2 px wide from x 10 has white, then the line.
        const stripe = yield* ffmpeg(folder, [
          "-f",
          "lavfi",
          "-i",
          "color=c=white:s=32x16:r=30:d=0.1,drawbox=x=11:y=0:w=1:h=16:color=black:t=fill",
          "-pix_fmt",
          "yuv420p",
          "-c:v",
          "ffv1",
          "stripe.mkv",
        ])
        expect(stripe).toBe(0)
        const shown = { width: 32, height: 16 }
        const [line = new Uint8Array()] = yield* Played.stills(
          `${folder}/stripe.mkv`,
          [0],
          { width: 8, height: 64 },
          { shown, region: { left: 11, top: 0, right: 12, bottom: 8 } },
        )
        expect(Math.max(...line.filter((_, index) => index % 4 === 0))).toBeLessThan(40)
        const [pair = new Uint8Array()] = yield* Played.stills(
          `${folder}/stripe.mkv`,
          [0],
          { width: 2, height: 8 },
          { shown, region: { left: 10, top: 0, right: 12, bottom: 8 } },
        )
        expect([pair[0], pair[4]]).toEqual([
          expect.toSatisfy((red: number) => red > 215),
          expect.toSatisfy((red: number) => red < 40),
        ])

        // A file has pixels, not views.
        const named = yield* corte(folder, ["strip", "film.mp4", "--focus", "Hand", "--output", "hand.png"])
        expect(named.answer).toMatchObject({
          ok: false,
          code: "film_flag_error",
          message: expect.stringContaining("--focus Hand is for a film"),
        })

        const shot = yield* corte(folder, ["strip", "film.mp4", "--shot", "Pulse", "--output", "scene.png"])
        expect(shot.code).not.toBe(0)
        expect(shot.answer).toMatchObject({
          ok: false,
          code: "film_flag_error",
          message: expect.stringContaining("--shot is for a film, and film.mp4 is a rendered video"),
        })

        // Without a model that hears, in a cache of its own: the loudness the film's mix has.
        const cache = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const env = { CORTE_CACHE: cache }
        const fromFile = yield* corte(folder, ["listen", "film.mp4"], env)
        const fromFilm = yield* corte(folder, ["listen", fixture], env)
        expect(fromFile).toMatchObject({
          code: 0,
          answer: {
            ok: true,
            fps: 30,
            frames: 270,
            // Mixed at −18.6 LUFS: a platform would play it quieter than others.
            warnings: [{ frame: 0, message: expect.stringContaining("compare it with the encoded file") }],
          },
        })
        expect(fromFile.answer).not.toHaveProperty("phrases")
        const loudness = (answer: unknown) =>
          typeof answer === "object" && answer !== null && "loudness" in answer ? Number(answer.loudness) : Number.NaN
        expect(Math.abs(loudness(fromFile.answer) - loudness(fromFilm.answer))).toBeLessThan(0.5)

        const loud = yield* corte(folder, ["listen", "film.mp4", "--loudness", "-14"], env)
        expect(loud.answer).toMatchObject({ ok: false, code: "film_flag_error" })
      }).pipe(Effect.scoped, Effect.provide(services)),
    180_000,
  )
})
