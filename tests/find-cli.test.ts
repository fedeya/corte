import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as Find from "../packages/cli/src/reading/find.ts"
import * as Media from "../packages/cli/src/reading/media.ts"
import * as SpeechInstall from "../packages/core/src/speech/install.ts"
import { services } from "./support.ts"

// The readers `corte install reading` has put where corte looks for them.
const readers = await Effect.runPromise(
  Effect.filter(SpeechInstall.readers, (reader) => SpeechInstall.readerInstalled(reader.name)).pipe(
    Effect.provide(services),
  ),
)

const cli = fileURLToPath(new URL("../packages/cli/src/cli.ts", import.meta.url))
const root = fileURLToPath(new URL("..", import.meta.url))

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
  const answer: unknown = JSON.parse(out.trim().split("\n").at(-1) ?? "null")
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

describe("corte find", () => {
  it.live(
    "finds when a recording changes at its frames' own times, and only in the region asked",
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
            { start: 1.04, frames: [26, 26], box: first },
            { start: 2.32, frames: [50, 50], box: second },
          ],
          warnings: [expect.stringContaining("didn't come evenly")],
        })
        // A region that leaves the boxes out sees nothing; one past the picture is refused.
        const elsewhere = yield* corte(folder, ["find", "screen.mp4", "--changes", "--region", "120,0,180,180"])
        expect(elsewhere.answer).toMatchObject({ ok: true, changes: [] })
        const past = yield* corte(folder, ["find", "screen.mp4", "--changes", "--region", "0,0,400,180"])
        expect(past.code).not.toBe(0)
        expect(past.answer).toMatchObject({ ok: false, code: "region_outside_error" })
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
      const late = yield* corte(folder, ["find", "late.mp4", "--changes", "--region", "1,1,101,101"])
      expect(late.answer).toMatchObject({
        ok: true,
        changes: [{ start: 1.04, frames: [26, 26], box: { left: 40, top: 40, right: 100, bottom: 70 } }],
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
            'import { Composition, Film, Video } from "corte"',
            'import { assets } from "../../examples/hello-video/settings.ts"',
            "const Prompt = Video.view({",
            '  name: "Prompt",',
            "  view: (h) =>",
            "    h.group(",
            '      h.rect.geometry({ x: 0, y: 0, width: 640, height: 360 }).style({ fill: "#101820" }),',
            '      h.label.geometry({ x: 60, y: 280 }).style({ fontSize: 28, fill: "#FFFFFF" }).children("Allow once or deny"),',
            '      h.label.geometry({ x: 60, y: 120 }).style({ fontSize: 24, fill: "#C0C0C0" }).children("¿Querés guardar el pingüino?"),',
            "    ),",
            "})",
            "export default Film.composition({",
            "  video: { width: 640, height: 360, fps: 10 },",
            "  assets,",
            '  timeline: () => Film.shot(Prompt, Effect.sleep("1 second")),',
            "}).pipe(Composition.entry)",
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
        // An image doesn't change.
        const still = yield* corte(folder, ["find", "prompt.png", "--changes"])
        expect(still.answer).toMatchObject({ ok: false, code: "still_has_no_changes_error" })
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )
})
