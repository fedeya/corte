import * as ReaderInstall from "../src/reading/reader-install.ts"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Assets, Film, Footage, Video } from "corte-video"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import * as Span from "@corte/runtime/Span"
import { Duration, Effect, FileSystem, Option, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as Find from "../src/reading/find.ts"
import * as Media from "../src/reading/media.ts"
import { services } from "../../../tests/support.ts"

// The readers `corte install reading` has put where corte looks for them.
const readers = await Effect.runPromise(
  Effect.filter(ReaderInstall.readers, (reader) => ReaderInstall.readerInstalled(reader.name)).pipe(
    Effect.provide(services),
  ),
)

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
const root = fileURLToPath(new URL("../../..", import.meta.url))

/** Runs corte in `cwd`, with `env` over this process's: its JSON answer, and how it exited. */
const corte = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>, env: Record<string, string> = {}) {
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
  const answer: unknown = JSON.parse(out)
  return { answer, code: Number(code) }
}, Effect.scoped)

const ffmpeg = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const code = yield* spawner.exitCode(ChildProcess.make("ffmpeg", ["-v", "error", "-y", ...args], { cwd }))
  if (code !== 0) return yield* Effect.die(new Error(`ffmpeg exited ${code} making the test's video`))
})

// A screen recording of 3 s at 25 fps, white: a black box at (40, 40) from its frame 26, and one
// at (200, 100) from its frame 50; and captures lost after frame 40, every frame after it 0.32 s
// late, as a recorder under load loses them.
const recording = (cwd: string) =>
  ffmpeg(cwd, [
    "-f",
    "lavfi",
    "-i",
    [
      "color=c=white:s=320x180:r=25:d=3",
      "drawbox=x=40:y=40:w=60:h=30:color=black:t=fill:enable='gte(n,26)'",
      "drawbox=x=200:y=100:w=40:h=40:color=black:t=fill:enable='gte(n,50)'",
      String.raw`setpts='N/25/TB+gt(N\,40)*0.32/TB'`,
    ].join(","),
    "-fps_mode",
    "passthrough",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "screen.mp4",
  ])

// A film at 30 fps that shows the recording, from its start, at half its size at (100, 50).
const film = [
  'import { Effect, Schema } from "effect"',
  'import { Assets, Film, Footage, Video } from "corte-video"',
  'const Recording = Assets.video("Recording", new URL("./screen.mp4", import.meta.url))',
  "const Monitor = Video.view({",
  '  name: "Monitor",',
  "  props: Schema.Struct({ clip: Footage.Clip }),",
  "  reads: { time: Video.Time },",
  "  view: (h) =>",
  "    h.group(",
  '      h.rect.geometry({ at: { x: 0, y: 0 }, width: 480, height: 270 }).style({ fill: "#303030" }),',
  "      h.video.clip(h.props.clip, h.reads.time).geometry({ at: { x: 100, y: 50 }, width: 160, height: 90 }),",
  "    ),",
  "})",
  "export default Film.make({",
  "  video: { width: 480, height: 270, fps: 30 },",
  "  timeline: () =>",
  "    Film.shot(",
  "      Monitor,",
  "      Effect.gen(function* () {",
  "        const clip = yield* Footage.play(Recording, { gain: 0 })",
  "        yield* Film.until(clip.end)",
  "        return { clip }",
  "      }),",
  "    ),",
  "}).pipe(Film.entry)",
].join("\n")

// The tests run at once, each in its own folder and process, and on CI's four cores they wait on
// each other: a minute each, not the default 5 s.
describe.concurrent("corte find", { timeout: 60_000 }, () => {
  it.live(
    "finds when a recording changes at its frames' own times, and where a film draws the change",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        yield* recording(folder)

        // In the file: frame 26 at 1.04 s, and frame 50 at 2.32 s, not 50 / 25 = 2 s: the lost
        // capture is warned of.
        const first = { left: 40, top: 40, right: 100, bottom: 70 }
        const second = { left: 200, top: 100, right: 240, bottom: 140 }
        const file = yield* corte(folder, ["find", "screen.mp4", "--changes"])
        expect(file.code).toBe(0)
        expect(file.answer).toMatchObject({
          ok: true,
          kind: "video",
          width: 320,
          height: 180,
          frames: 75,
          rate: { steady: false },
          changes: [
            { start: 1.04, lastStart: 1.04, end: 1.08, frames: [26, 26], box: first },
            { start: 2.32, frames: [50, 50], box: second },
          ],
          warnings: [expect.stringContaining("didn't come evenly")],
        })
        // A region that leaves the boxes out sees nothing; one past the picture is refused.
        const elsewhere = yield* corte(folder, ["find", "screen.mp4", "--changes", "--region", "60x180+120+0"])
        expect(elsewhere.answer, JSON.stringify(elsewhere.answer)).toMatchObject({ ok: true, changes: [] })
        const past = yield* corte(folder, ["find", "screen.mp4", "--changes", "--region", "400x180+0+0"])
        expect(past.code).not.toBe(0)
        expect(past.answer).toMatchObject({ ok: false, code: "region_outside_error" })

        // Through the film, at half size: 1.04 s falls between the film's frames 31 and 32, and the film
        // first samples it at 32. The change at 2.32 s, between 69 and 70, shows from 70.
        yield* fs.writeFileString(`${folder}/Film.ts`, film)
        const through = yield* corte(folder, ["find", "Film.ts", "--footage", "Recording", "--changes"])
        expect(through.code, JSON.stringify(through.answer)).toBe(0)
        const halved = { left: 120, top: 70, right: 150, bottom: 85 }
        const halvedSecond = { left: 200, top: 100, right: 220, bottom: 120 }
        expect(through.answer).toMatchObject({
          ok: true,
          footage: { name: "Recording", width: 320, height: 180 },
          changes: [
            { frame: 32, box: halved, video: { start: 1.04, lastStart: 1.04, end: 1.08, frames: [26, 26] } },
            { frame: 70, box: halvedSecond, video: { frames: [50, 50] } },
          ],
        })
        // The film as it renders shows them there: the frames its decoder picks are the ones said.
        const rendered = yield* corte(folder, ["render", "Film.ts", "--output", "film.mp4", "--silent"])
        expect(rendered.code).toBe(0)
        const seen = yield* corte(folder, ["find", "film.mp4", "--changes", "--region", "160x90+100+50"])
        expect(seen.answer).toMatchObject({
          changes: [
            { frames: [32, 32], box: halved },
            { frames: [70, 70], box: halvedSecond },
          ],
        })
        // A shot range that ends before them: nothing to show them on.
        const before = yield* corte(folder, [
          "find",
          "Film.ts",
          "--footage",
          "Recording",
          "--changes",
          "--range",
          "0:30",
        ])
        expect(before.answer).toMatchObject({ ok: true, changes: [] })
        // One that starts on the second: shown there, against the frame before, out of the range.
        const onIt = yield* corte(folder, [
          "find",
          "Film.ts",
          "--footage",
          "Recording",
          "--changes",
          "--range",
          "70:80",
        ])
        expect(onIt.answer).toMatchObject({ ok: true, changes: [{ frame: 70, box: halvedSecond }] })
        // A card the film draws over where the second change shows hides it: the frames as drawn say so.
        yield* fs.writeFileString(
          `${folder}/Film.ts`,
          film.replace(
            "      h.video.clip(h.props.clip, h.reads.time).geometry({ at: { x: 100, y: 50 }, width: 160, height: 90 }),",
            [
              "      h.video.clip(h.props.clip, h.reads.time).geometry({ at: { x: 100, y: 50 }, width: 160, height: 90 }),",
              '      h.rect.geometry({ at: { x: 190, y: 90 }, width: 50, height: 50 }).style({ fill: "#808080" }),',
            ].join("\n"),
          ),
        )
        const covered = yield* corte(folder, ["find", "Film.ts", "--footage", "Recording", "--changes"])
        expect(covered.answer).toMatchObject({ ok: true, changes: [{ frame: 32, box: halved }] })
        expect(covered.answer).toHaveProperty("changes.length", 1)
        // Looked for from the frame it's on, it's still checked against the frame before: hidden.
        const fromIt = yield* corte(folder, [
          "find",
          "Film.ts",
          "--footage",
          "Recording",
          "--changes",
          "--range",
          "70:80",
        ])
        expect(fromIt.answer).toMatchObject({ ok: true, changes: [] })
        // Drawn past the frame's right edge, from x = 400: the first change shows, at its place moved
        // by 300; the second, at 500, would be past the edge, and doesn't.
        yield* fs.writeFileString(`${folder}/Film.ts`, film.replace("x: 100, y: 50", "x: 400, y: 50"))
        const beyond = yield* corte(folder, ["find", "Film.ts", "--footage", "Recording", "--changes"])
        expect(beyond.answer).toMatchObject({
          ok: true,
          changes: [
            {
              frame: 32,
              box: { ...halved, left: 420, right: 450 },
              video: { start: 1.04, lastStart: 1.04, end: 1.08, frames: [26, 26] },
            },
          ],
        })
        expect(beyond.answer).toHaveProperty("changes.length", 1)
        yield* fs.writeFileString(`${folder}/Film.ts`, film)
        // A recording in a transport stream, `.mts` as a TypeScript file can be named, is a recording:
        // only --footage makes a file a film. A film without it, or a recording with it, says so.
        yield* ffmpeg(folder, ["-i", "screen.mp4", "-c", "copy", "-f", "mpegts", "screen.mts"])
        const stream = yield* corte(folder, ["find", "screen.mts", "--changes"])
        expect(stream.answer).toMatchObject({ ok: true, changes: [{ box: first }, { box: second }] })
        const unsaid = yield* corte(folder, ["find", "Film.ts", "--changes"])
        expect(unsaid.answer).toMatchObject({ ok: false, message: expect.stringContaining("--footage Screen") })
        const notFilm = yield* corte(folder, ["find", "screen.mp4", "--footage", "Recording", "--changes"])
        expect(notFilm.answer).toMatchObject({ ok: false, message: expect.stringContaining("give the film") })
        // A video the requested frames never draw, with the names found.
        const unknown = yield* corte(folder, ["find", "Film.ts", "--footage", "Screen", "--changes"])
        expect(unknown.code).not.toBe(0)
        expect(unknown.answer).toMatchObject({
          ok: false,
          code: "footage_not_shown_error",
          message: expect.stringContaining('found "Recording"'),
        })
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.live("counts a video's times from its start, and cuts an odd region exactly", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.makeDirectory(`${root}/out`, { recursive: true })
      const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
      // A recording whose clock starts at 5 s, as one cut from a longer one does.
      yield* ffmpeg(folder, [
        "-f",
        "lavfi",
        "-i",
        "color=c=white:s=320x180:r=25:d=2,drawbox=x=40:y=40:w=60:h=30:color=black:t=fill:enable='gte(n,26)'",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-output_ts_offset",
        "5",
        "late.mp4",
      ])
      const late = yield* corte(folder, ["find", "late.mp4", "--changes", "--region", "100x100+1+1"])
      expect(late.answer).toMatchObject({
        ok: true,
        changes: [
          {
            start: 1.04,
            lastStart: 1.04,
            end: 1.08,
            frames: [26, 26],
            box: { left: 40, top: 40, right: 100, bottom: 70 },
          },
        ],
      })
      // Frames cut at an odd place and size come out that size, every one asked for.
      const media = yield* Media.probe(`${folder}/late.mp4`)
      const { times } = yield* Media.scan(media, { left: 0, top: 0, right: 320, bottom: 180 })
      const sizes = yield* Media.pictures(
        media,
        { left: 1, top: 1, right: 102, bottom: 102 },
        { indices: [0, 30], times },
        (picture) => Effect.succeed([picture.width, picture.height, picture.bgr.length]),
      )
      expect(sizes).toEqual([
        [101, 101, 101 * 101 * 3],
        [101, 101, 101 * 101 * 3],
      ])
      // Each batch read from just before its first frame: the frames asked for, and no others,
      // though the clock starts at 5 s. Frame 25 is the last before the box, 26 the first with it.
      const dark = (picture: Media.Picture) => Effect.succeed(picture.bgr.some((level) => level < 128))
      const box = { left: 40, top: 40, right: 100, bottom: 70 }
      expect(yield* Media.pictures(media, box, { indices: [25], times }, dark)).toEqual([false])
      expect(yield* Media.pictures(media, box, { indices: [26, 49], times }, dark)).toEqual([true, true])
      // Each frame's time exact, as FFmpeg counts it, not as it prints it, six decimals: at 60 fps,
      // frame 131 is 131 / 60 s, halfway between a film at 30's frames 65 and 66.
      yield* ffmpeg(folder, ["-f", "lavfi", "-i", "color=c=white:s=64x36:r=60:d=3", "-c:v", "libx264", "sixty.mp4"])
      const sixty = yield* Media.scan(yield* Media.probe(`${folder}/sixty.mp4`), {
        left: 0,
        top: 0,
        right: 64,
        bottom: 36,
      })
      expect(Math.abs((sixty.times[131] ?? 0) * 60 - 131)).toBeLessThan(1e-9)
      // The picture ends where its last frame stops showing, at 2 s, though its sound plays to 6 s.
      yield* ffmpeg(folder, [
        "-f",
        "lavfi",
        "-i",
        "color=c=white:s=64x36:r=25:d=2",
        "-f",
        "lavfi",
        "-i",
        "sine=d=6",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "sounding.mp4",
      ])
      const sounding = yield* Media.probe(`${folder}/sounding.mp4`)
      expect(sounding.seconds).toBeCloseTo(6, 1)
      const heard = yield* Media.scan(sounding, { left: 0, top: 0, right: 64, bottom: 36 })
      expect(heard.end).toBeCloseTo(2, 2)
      const many = Array.from({ length: 250 }, (_, at) => at % 50)
      const all = yield* Media.pictures(media, box, { indices: many, times }, dark)
      expect(all).toEqual(many.map((index) => index >= 26))
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.live("finds a fade too slow to tell from one frame to the next", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.makeDirectory(`${root}/out`, { recursive: true })
      const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
      // White to black over 30 frames: about 8 of 255 gray levels a frame, under what one counts.
      yield* ffmpeg(folder, [
        "-f",
        "lavfi",
        "-i",
        "color=c=white:s=160x90:r=25:d=2,fade=t=out:st=0.4:d=1.2",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "fade.mp4",
      ])
      const fade = yield* corte(folder, ["find", "fade.mp4", "--changes"])
      const { changes } = yield* Schema.decodeUnknownEffect(Schema.Struct({ changes: Schema.Array(Find.Change) }))(
        fade.answer,
      )
      expect(changes.length).toBeGreaterThan(2)
      // Each over the whole picture, the first soon after it starts, the last near black.
      expect(changes[0]?.start).toBeLessThan(0.65)
      expect(changes.at(-1)?.brightness.after).toBeLessThan(0.12)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.live(
    "finds a change on a frame the film skips, and not one that comes and goes between two it shows",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        // At 60 fps: black from frame 7 on, and a flash on frame 4 only; the film, at 10 fps, shows
        // frames 0, 6 and 12. The persistent change first shows on film frame 2.
        yield* ffmpeg(folder, [
          "-f",
          "lavfi",
          "-i",
          "color=c=white:s=320x180:r=60:d=1,drawbox=x=40:y=40:w=60:h=30:color=black:t=fill:enable='gte(n,7)',drawbox=x=200:y=100:w=40:h=40:color=black:t=fill:enable='eq(n,4)'",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "screen.mp4",
        ])
        yield* fs.writeFileString(`${folder}/Film.ts`, film.replace("fps: 30", "fps: 10"))
        const through = yield* corte(folder, ["find", "Film.ts", "--footage", "Recording", "--changes"])
        const halved = { left: 120, top: 70, right: 150, bottom: 85 }
        expect(through.answer).toMatchObject({ ok: true, changes: [{ frame: 2, box: halved }] })
        expect(through.answer).toHaveProperty("changes.length", 1)
        // The film as it renders shows it there, and no flash.
        const rendered = yield* corte(folder, ["render", "Film.ts", "--output", "film.mp4", "--silent"])
        expect(rendered.code).toBe(0)
        const seen = yield* corte(folder, ["find", "film.mp4", "--changes", "--region", "160x90+100+50"])
        expect(seen.answer).toMatchObject({ changes: [{ frames: [2, 2], box: halved }] })
        expect(seen.answer).toHaveProperty("changes.length", 1)
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.live(
    "uses the stream clock for a copied final picture, a whole clip and a nonzero transport origin",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const folder = yield* fs.makeTempDirectoryScoped()
        const Screen = Video.view({
          name: "Screen",
          props: Schema.Struct({ clip: Footage.Clip }),
          reads: { time: Video.Time },
          view: (h) => h.video.clip(h.props.clip, h.reads.time),
        })
        const blank = Video.view({ name: "Blank", view: (h) => h.group() })
        for (const count of [31, 20, 120]) {
          const transport = count === 120
          const fps = transport ? 120 : 30
          const name = transport ? "high.ts" : `${count}.mp4`
          yield* ffmpeg(folder, [
            "-f",
            "lavfi",
            "-i",
            `testsrc2=s=64x36:r=${fps}:d=2`,
            "-frames:v",
            String(count),
            "-an",
            "-c:v",
            "libx264",
            "-bf",
            "2",
            ...(transport ? ["-f", "mpegts"] : ["-movie_timescale", "90000"]),
            name,
          ])
          const path = `${folder}/${name}`
          const media = yield* Media.probe(path)
          const scan = yield* Media.scan(media, { left: 0, top: 0, right: 64, bottom: 36 })
          expect(scan.times[0]).toBe(0)
          expect(scan.times[1]).toBeCloseTo(1 / fps, 12)
          expect(scan.end).toBeCloseTo(count / fps, 12)
          expect(media.seconds).toBeCloseTo(count / fps, 12)
          const file = Assets.video("Dial", path)
          const prepared = yield* Film.prepare(
            Film.make({
              video: { width: 64, height: 36, fps: 30 },
              defaultFont,
              timeline: () =>
                Effect.gen(function* () {
                  yield* Film.shot(
                    Screen,
                    Effect.gen(function* () {
                      const clip = yield* Footage.play(file, {
                        from: count === 31 ? "1 second" : "0 seconds",
                        rate: transport ? 0.25 : 1,
                      })
                      expect(Duration.toNanosUnsafe(clip.to)).toBe(
                        Duration.toNanosUnsafe(Duration.seconds(count / fps)),
                      )
                      yield* Film.until(clip.end)
                      return { clip }
                    }),
                  )
                  if (count === 31) yield* Film.shot(blank, { length: "1 frame" })
                }),
            }),
            undefined,
          )
          expect(prepared.video.durationInFrames).toBe(count === 31 ? 2 : count)
          if (count === 31) expect(prepared.shots[1]?.startFrame).toBe(1)
          const [video] = prepared.assets.videos.values()
          if (video?.kind !== "raster") return expect.fail("missing recording")
          expect(video.seconds).toBe(media.seconds)
          if (transport) {
            const first = yield* video.frameAt(Duration.zero)
            expect(Duration.toNanosUnsafe(first.start)).toBe(0n)
            expect((yield* video.frameAt(Duration.nanos(8_333_332n))).index).toBe(0)
            expect((yield* video.frameAt(Duration.nanos(8_333_333n))).index).toBe(1)
          }
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live("bounds a final VFR occurrence by the file end after a long gap", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const folder = yield* fs.makeTempDirectoryScoped()
      yield* ffmpeg(folder, [
        "-f",
        "lavfi",
        "-i",
        "color=white:s=64x36:r=10:d=0.4,drawbox=x=0:y=0:w=30:h=30:color=black:t=fill:enable='gte(n,3)'",
        "-vf",
        "setpts='N+7*gte(N,3)'",
        "-fps_mode",
        "passthrough",
        "-c:v",
        "ffv1",
        "tail.mkv",
      ])
      const media = yield* Media.probe(`${folder}/tail.mkv`)
      const box = { left: 0, top: 0, right: 64, bottom: 36 }
      const { times, end } = yield* Media.scan(media, box)
      expect(times).toEqual([0, 0.1, 0.2, 1])
      const reads = [{ first: 3, last: 3, lines: [{ text: "End", box, confidence: 1 }] }]
      const [hit] = Find.occurrencesOf(reads, "End", times, end)
      expect(hit?.end).toBe(1.1)
      expect(hit?.end).toBe(media.seconds)
      const tail = yield* corte(folder, ["find", "tail.mkv", "--changes"])
      expect(tail.answer).toMatchObject({ changes: [{ start: 1, lastStart: 1, end: 1.1, frames: [3, 3] }] })
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.live(
    "copies find times from text and JSON into an exact trim, including adjacent pictures and variable rates",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const region = { left: 0, top: 0, right: 64, bottom: 36 }
        const Screen = Video.view({
          name: "Replay",
          props: Schema.Struct({ clip: Footage.Clip }),
          reads: { time: Video.Time },
          view: (h) => h.video.clip(h.props.clip, h.reads.time),
        })
        const copy = Schema.decodeUnknownEffect(Schema.TemplateLiteral([Schema.Finite, " seconds"]))
        const spans = Effect.fnUntraced(function* (description: string) {
          const words = description.match(/[\d.]+ seconds/g)
          const from = yield* copy(words?.[0])
          const to = yield* copy(words?.[1])
          expect(Option.isSome(Span.parse(from)) && Option.isSome(Span.parse(to))).toBe(true)
          return { from, to }
        })
        expect(Find.seconds(1e-9)).toBe("0.000000001 seconds")
        expect(Find.seconds(1.23)).toBe("1.230 seconds")
        for (const variable of [false, true]) {
          const name = variable ? "uneven.mp4" : "sixty.mp4"
          // Three successive changes. Picture 133 is the last change and the first
          // picture without the words. No still frame to absorb a rounding error.
          const shifts = variable ? "+gte(N,131)+40*gte(N,132)+7*gte(N,133)" : ""
          yield* ffmpeg(folder, [
            "-f",
            "lavfi",
            "-i",
            "color=white:s=64x36:r=60:d=2.5,drawbox=x=10:y=10:w=35:h=20:color=black:t=fill:enable='eq(n,131)',drawbox=x=10:y=10:w=35:h=20:color=gray:t=fill:enable='eq(n,132)'",
            "-vf",
            `settb=1/12000,setpts='200*N${shifts}'`,
            "-enc_time_base:v",
            "1/12000",
            "-fps_mode",
            "passthrough",
            "-c:v",
            "libx264",
            name,
          ])
          const path = `${folder}/${name}`
          const { times, end } = yield* Media.scan(yield* Media.probe(path), region)
          // Supply the recognition result so this runs without an installed OCR model.
          const reads = [{ first: 131, last: 132, lines: [{ text: "Replay", box: region, confidence: 1 }] }]
          const [found] = Find.occurrencesOf(reads, "Replay", times, end)
          if (!found) return expect.fail("missing text")
          const occurrence = yield* Schema.decodeEffect(Schema.fromJsonString(Find.Occurrence))(JSON.stringify(found))
          const answer = yield* corte(folder, ["find", name, "--changes"])
          const { changes } = yield* Schema.decodeUnknownEffect(Schema.Struct({ changes: Schema.Array(Find.Change) }))(
            answer.answer,
          )
          const [change] = changes
          if (!change || change.end === undefined || occurrence.start === undefined || occurrence.end === undefined) {
            return expect.fail("missing times")
          }
          expect(change.frames).toEqual([131, 133])
          expect(occurrence.frames).toEqual([131, 132])
          expect([change.start, change.lastStart]).toEqual([occurrence.start, occurrence.end])
          expect([change.start, change.lastStart, change.end]).toEqual(
            variable ? [2.183416667, 2.220666667, 2.237333333] : [2.183333333, 2.216666667, 2.233333333],
          )
          const description = Find.describeChange(change)
          const last = yield* copy(/lastStart ([\d.]+ seconds)/.exec(description)?.[1])
          const file = Assets.video("Replay", path)
          for (const [trim, final] of [
            [yield* spans(Find.describeOccurrence(found)), 132],
            [{ from: Duration.seconds(occurrence.start), to: Duration.seconds(occurrence.end) }, 132],
            [yield* spans(description), 133],
            [{ from: Duration.seconds(change.start), to: Duration.seconds(change.end) }, 133],
          ] as const) {
            const prepared = yield* Film.prepare(
              Film.make({
                video: { width: 64, height: 36, fps: 60 },
                defaultFont,
                timeline: () =>
                  Film.shot(
                    Screen,
                    Effect.gen(function* () {
                      const clip = yield* Footage.play(file, trim)
                      yield* Effect.sleep("100 millis")
                      return { clip }
                    }),
                  ),
              }),
              undefined,
            )
            const [source] = prepared.assets.videos.values()
            if (source?.kind !== "raster") return expect.fail("no source")
            const shown = yield* Effect.forEach([0, 4], (i) =>
              Effect.gen(function* () {
                const scene = yield* prepared.sceneAt(Film.FrameIndex.make(i))
                const node = scene.root.children.find((item) => item._tag === "Video")
                if (!node) return expect.fail("missing screen")
                return (yield* source.frameAt(Duration.seconds(node.time))).index
              }),
            )
            expect(shown).toEqual([131, final])
            expect((yield* source.frameAt(trim.to)).index).toBe(final + 1)
            expect((yield* source.frameAt(last)).index).toBe(133)
            expect((yield* source.frameAt(Duration.seconds(change.lastStart))).index).toBe(133)
          }
        }
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live(
    "finds a one-picture flash at quarter speed with a shifted file clock",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        yield* ffmpeg(folder, [
          "-f",
          "lavfi",
          "-i",
          "color=c=white:s=320x180:r=120:d=1,drawbox=x=40:y=40:w=60:h=30:color=black:t=fill:enable='eq(n,62)'",
          "-output_ts_offset",
          "2",
          "-c:v",
          "libx264",
          "-bf",
          "3",
          "screen.mp4",
        ])
        yield* fs.writeFileString(
          `${folder}/Film.ts`,
          film.replace("{ gain: 0 }", '{ gain: 0, rate: 0.25, to: "1 second" }'),
        )
        const through = yield* corte(folder, ["find", "Film.ts", "--footage", "Recording", "--changes"])
        expect(through.answer).toMatchObject({
          ok: true,
          changes: [{ frame: 62, video: { start: 0.516666667, lastStart: 0.525, end: 0.533333333, frames: [62, 63] } }],
        })
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  )

  it.live("finds a change in footage the film plays at twice its rate", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.makeDirectory(`${root}/out`, { recursive: true })
      const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
      // 30 fps, black from its frame 1; at twice the rate the film shows its frames 0, 2, 4, …
      yield* ffmpeg(folder, [
        "-f",
        "lavfi",
        "-i",
        "color=c=white:s=320x180:r=30:d=1,drawbox=x=40:y=40:w=60:h=30:color=black:t=fill:enable='gte(n,1)'",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "screen.mp4",
      ])
      yield* fs.writeFileString(`${folder}/Film.ts`, film.replace("{ gain: 0 }", "{ gain: 0, rate: 2 }"))
      const through = yield* corte(folder, ["find", "Film.ts", "--footage", "Recording", "--changes"])
      expect(through.answer).toMatchObject({
        ok: true,
        // On the film's frame 1, which shows the video's 2; the change is the video's frame 1.
        changes: [{ frame: 1, box: { left: 120, top: 70, right: 150, bottom: 85 }, video: { frames: [1, 1] } }],
      })
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.live("says which reader to install when none is, or not the one asked for", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.makeDirectory(`${root}/out`, { recursive: true })
      const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
      yield* ffmpeg(folder, ["-f", "lavfi", "-i", "color=c=white:s=64x36", "-frames:v", "1", "blank.png"])
      const empty = { CORTE_CACHE: `${folder}/cache` }
      const none = yield* corte(folder, ["find", "blank.png", "--text", "Allow"], empty)
      expect(none.answer).toMatchObject({
        ok: false,
        code: "reader_missing_error",
        message: expect.stringContaining("pp-ocrv6-medium (78 MB, recommended) or pp-ocrv6-tiny (6 MB)"),
        next: "corte install reading",
      })
      const tiny = yield* corte(folder, ["find", "blank.png", "--text", "Allow", "--reader", "pp-ocrv6-tiny"], empty)
      expect(tiny.answer).toMatchObject({
        ok: false,
        code: "reader_missing_error",
        next: "corte install reading pp-ocrv6-tiny",
      })
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  // Text is read with each reader `corte install reading` put where corte finds it from its own
  // config, `CORTE_CACHE` first, as the command it runs does.
  it.live.skipIf(readers.length === 0)(
    "finds where a text shows on a picture, accents and all, its box the words', not the line's",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        yield* fs.writeFileString(
          `${folder}/Prompt.ts`,
          [
            'import { Effect } from "effect"',
            'import { Film, Video } from "corte-video"',
            'import { assets } from "../../examples/hello-video/settings.ts"',
            "const Prompt = Video.view({",
            '  name: "Prompt",',
            "  view: (h) =>",
            "    h.group(",
            '      h.rect.geometry({ at: { x: 0, y: 0 }, width: 640, height: 360 }).style({ fill: "#101820" }),',
            '      h.label.geometry({ at: { x: 60, y: 280 }, anchor: { y: "baseline" } }).style({ fontSize: 28, fill: "#FFFFFF" }).children("Allow once or deny"),',
            '      h.label.geometry({ at: { x: 60, y: 120 }, anchor: { y: "baseline" } }).style({ fontSize: 24, fill: "#C0C0C0" }).children("¿Querés guardar el pingüino?"),',
            "    ),",
            "})",
            "export default Film.make({",
            "  video: { width: 640, height: 360, fps: 10 },",
            "  assets,",
            '  timeline: () => Film.shot(Prompt, Effect.sleep("1 second")),',
            "}).pipe(Film.entry)",
          ].join("\n"),
        )
        const drawn = yield* corte(folder, ["frame", "Prompt.ts", "--at", "0", "--output", "prompt.png"])
        expect(drawn.code).toBe(0)
        for (const reader of readers) {
          const found = yield* corte(folder, ["find", "prompt.png", "--text", "allow  ONCE", "--reader", reader.name])
          expect(found.code).toBe(0)
          expect(found.answer).toMatchObject({
            ok: true,
            kind: "image",
            text: { reader: reader.name, occurrences: [{ frames: [0, 0] }] },
          })
          const { text } = yield* Schema.decodeUnknownEffect(
            Schema.Struct({ text: Schema.Struct({ occurrences: Schema.Array(Schema.Struct({ box: Find.Box })) }) }),
          )(found.answer)
          const [occurrence] = text.occurrences
          // The two words, from the line's start, short of "or deny".
          expect(occurrence?.box.left).toBeCloseTo(60, -1)
          expect(occurrence?.box.right).toBeLessThan(260)
          expect(occurrence?.box.top).toBeGreaterThan(250)
          expect(occurrence?.box.bottom).toBeLessThan(295)
          // Spanish, its accents, ñ and ü, written or not.
          const spanish = yield* corte(folder, [
            "find",
            "prompt.png",
            "--text",
            "querés guardar el pingüino",
            "--reader",
            reader.name,
          ])
          expect(spanish.answer).toMatchObject({
            ok: true,
            text: { occurrences: [{ line: "¿Querés guardar el pingüino?" }] },
          })
          const plain = yield* corte(folder, [
            "find",
            "prompt.png",
            "--text",
            "queres guardar el pinguino",
            "--reader",
            reader.name,
          ])
          expect(plain.answer).toMatchObject({
            ok: true,
            text: { occurrences: [{ line: "¿Querés guardar el pingüino?" }] },
          })
        }
        // A recording of it whose sound plays on after its picture: the words end with the picture.
        yield* ffmpeg(folder, [
          "-loop",
          "1",
          "-r",
          "25",
          "-t",
          "2",
          "-i",
          "prompt.png",
          "-f",
          "lavfi",
          "-i",
          "sine=d=6",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "sounding.mp4",
        ])
        const sounding = yield* corte(folder, ["find", "sounding.mp4", "--text", "allow once"])
        expect(sounding.answer).toMatchObject({
          ok: true,
          seconds: expect.closeTo(6, 1),
          text: { occurrences: [{ start: 0, end: 2, frames: [0, 49] }] },
        })
        // Through a film that plays it, recorded: found on its frames; under a card the film draws over
        // the words, on none, though the line above still shows.
        const recorded = yield* corte(folder, ["render", "Prompt.ts", "--output", "prompt.mp4", "--silent"])
        expect(recorded.code).toBe(0)
        const playing = (cover: boolean) =>
          [
            'import { Effect, Schema } from "effect"',
            'import { Assets, Film, Footage, Video } from "corte-video"',
            'const Recording = Assets.video("Recording", new URL("./prompt.mp4", import.meta.url))',
            "const Monitor = Video.view({",
            '  name: "Monitor",',
            "  props: Schema.Struct({ clip: Footage.Clip }),",
            "  reads: { time: Video.Time },",
            "  view: (h) =>",
            "    h.group(",
            "      h.video.clip(h.props.clip, h.reads.time).geometry({ at: { x: 0, y: 0 }, width: 640, height: 360 }),",
            ...(cover
              ? ['      h.rect.geometry({ at: { x: 40, y: 255 }, width: 260, height: 60 }).style({ fill: "#E0E0E0" }),']
              : []),
            "    ),",
            "})",
            "export default Film.make({",
            "  video: { width: 640, height: 360, fps: 10 },",
            "  timeline: () =>",
            "    Film.shot(",
            "      Monitor,",
            "      Effect.gen(function* () {",
            "        const clip = yield* Footage.play(Recording, { gain: 0 })",
            "        yield* Film.until(clip.end)",
            "        return { clip }",
            "      }),",
            "    ),",
            "}).pipe(Film.entry)",
          ].join("\n")
        const [reader] = readers
        if (reader !== undefined) {
          yield* fs.writeFileString(`${folder}/Film.ts`, playing(false))
          const shows = yield* corte(folder, ["find", "Film.ts", "--footage", "Recording", "--text", "allow once"])
          expect(shows.answer).toMatchObject({ ok: true, text: { occurrences: [{ frames: [0, 9] }] } })
          yield* fs.writeFileString(`${folder}/Film.ts`, playing(true))
          const hidden = yield* corte(folder, ["find", "Film.ts", "--footage", "Recording", "--text", "allow once"])
          expect(hidden.answer).toMatchObject({ ok: true, text: { occurrences: [] } })
          const above = yield* corte(folder, ["find", "Film.ts", "--footage", "Recording", "--text", "querés guardar"])
          expect(above.answer).toMatchObject({ ok: true, text: { occurrences: [{ frames: [0, 9] }] } })
        }
        // An image doesn't change.
        const still = yield* corte(folder, ["find", "prompt.png", "--changes"])
        expect(still.answer).toMatchObject({ ok: false, code: "still_has_no_changes_error" })
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )
})
