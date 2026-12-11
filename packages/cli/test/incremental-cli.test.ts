import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { services } from "../../../tests/support.ts"

// `corte render --incremental` in segments: a second render joins what the first kept, and a revision
// encodes again only the segments whose frames it changed.

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
const root = fileURLToPath(new URL("../../..", import.meta.url))

/** Runs corte in `cwd` with its cache in `cache`: its JSON answer, and how it exited. */
const corte = Effect.fnUntraced(function* (cwd: string, cache: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const child = yield* spawner.spawn(
    ChildProcess.make(process.execPath, [cli, ...args, "--json"], {
      cwd,
      stdin: "ignore",
      stderr: "ignore",
      env: { CORTE_CACHE: cache },
      extendEnv: true,
    }),
  )
  const out = yield* child.stdout.pipe(Stream.decodeText(), Stream.mkString)
  const code = yield* child.exitCode
  const answer: unknown = JSON.parse(out.trim().split("\n").at(-1) ?? "null")
  return { answer, code: Number(code) }
}, Effect.scoped)

/** The segments a render's `--json` says it made, joined and encoded. */
const segmentsOf = Schema.decodeUnknownSync(
  Schema.Struct({
    incremental: Schema.Struct({
      segments: Schema.Struct({ count: Schema.Int, reused: Schema.Int, encoded: Schema.Int }),
    }),
  }),
)

/** What FFmpeg reads of a movie's streams: each one's kind and how many packets it has. */
const streamsOf = Effect.fnUntraced(function* (file: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const out = yield* spawner.string(
    ChildProcess.make("ffprobe", [
      "-v",
      "error",
      "-count_packets",
      "-show_entries",
      "stream=codec_type,nb_read_packets",
      "-of",
      "csv=p=0",
      file,
    ]),
  )
  return out.trim().split("\n")
})

/** The colour at the middle of frame `frame` of a movie, as FFmpeg decodes it. */
const colorAt = Effect.fnUntraced(function* (file: string, frame: number) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const child = yield* spawner.spawn(
    ChildProcess.make("ffmpeg", [
      "-v",
      "error",
      "-i",
      file,
      "-vf",
      `select=eq(n\\,${frame}),crop=2:2:79:44`,
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ]),
  )
  const bytes = yield* child.stdout.pipe(Stream.runCollect)
  const [r = 0, g = 0, b = 0] = bytes.flatMap((chunk) => Array.from(chunk))
  return [r, g, b]
}, Effect.scoped)

// Two shots of 1.6 s: a card in a colour, then a square crossing a dark stage, a tick on its start.
// With `closing`, a third: the card's colour again.
const film = (card: string, closing = false) =>
  [
    'import { Effect, Schema } from "effect"',
    'import { Film, Sound, Video } from "corte-video"',
    'const tick = Sound.synth("tick", { length: "50 millis", render: () => 0.5 })',
    "const Card = Video.view({",
    '  name: "Card",',
    "  props: Schema.Struct({}),",
    `  view: (h) => h.group.style({ fill: "${card}" }),`,
    "})",
    "const Closing = Video.view({",
    '  name: "Closing",',
    "  props: Schema.Struct({}),",
    `  view: (h) => h.group.style({ fill: "${card}" }),`,
    "})",
    "const Crossing = Video.view({",
    '  name: "Crossing",',
    "  props: Schema.Struct({}),",
    "  reads: { time: Video.Time },",
    "  view: (h) =>",
    '    h.group.style({ fill: "#101018" }).children(',
    "      h.rect",
    "        .geometry({ at: { x: 10 + 2 * Video.frame(h.reads.time), y: 30 }, width: 30, height: 30 })",
    '        .style({ fill: "#E8543A" }),',
    "    ),",
    "})",
    "export default Film.make({",
    "  video: { width: 160, height: 90, fps: 30 },",
    "  timeline: () =>",
    "    Effect.gen(function* () {",
    '      yield* Film.shot(Card, Effect.as(Effect.sleep("1.6 seconds"), {}))',
    "      yield* Film.shot(",
    "        Crossing,",
    "        Effect.gen(function* () {",
    "          yield* Sound.play(tick)",
    '          yield* Effect.sleep("1.6 seconds")',
    "          return {}",
    "        }),",
    "      )",
    ...(closing ? ['      yield* Film.shot(Closing, Effect.as(Effect.sleep("1.6 seconds"), {}))'] : []),
    "    }),",
    "}).pipe(Film.entry)",
  ].join("\n")

describe("corte render --incremental", () => {
  it.live(
    "joins the segments an earlier render kept, and encodes again only those a revision changed",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const cache = `${folder}/cache`
        yield* fs.writeFileString(`${folder}/Film.ts`, film("#2060C0"))
        const render = (output: string) =>
          corte(folder, cache, ["render", "Film.ts", "--output", output, "--incremental"])

        // The first render draws every frame, the card once, and keeps every segment it encodes.
        const first = yield* render("first.mp4")
        expect(first.code).toBe(0)
        const made = segmentsOf(first.answer).incremental.segments.count
        expect(made).toBeGreaterThanOrEqual(2)
        expect(first.answer).toMatchObject({
          incremental: { hits: 47, misses: 1 + 48, segments: { count: made, reused: 0, encoded: made, stored: made } },
        })

        // The same film again: every segment joined as it was kept, nothing drawn or encoded.
        const second = yield* render("second.mp4")
        expect(second.answer).toMatchObject({
          incremental: {
            hits: 0,
            misses: 0,
            rasterizationsAvoided: 96,
            segments: { count: made, reused: made, framesReused: 96, encoded: 0 },
          },
        })
        expect(second.answer).not.toHaveProperty("ffmpeg")
        expect(yield* streamsOf(`${folder}/second.mp4`)).toEqual(yield* streamsOf(`${folder}/first.mp4`))
        // As long, picture and sound, as a render without --incremental.
        expect((yield* corte(folder, cache, ["render", "Film.ts", "--output", "plain.mp4"])).code).toBe(0)
        expect(yield* streamsOf(`${folder}/second.mp4`)).toEqual(yield* streamsOf(`${folder}/plain.mp4`))

        // The card in another colour: its segments encoded again, the crossing's joined as they were.
        yield* fs.writeFileString(`${folder}/Film.ts`, film("#C03020"))
        const revised = yield* render("revised.mp4")
        expect(revised.code).toBe(0)
        const { segments } = segmentsOf(revised.answer).incremental
        expect(segments.reused).toBeGreaterThanOrEqual(1)
        expect(segments.encoded).toBeGreaterThanOrEqual(1)
        // Drawn: the card in its new colour, once.
        expect(revised.answer).toMatchObject({ incremental: { hits: 47, misses: 1 } })
        const [red = 0, , blue = 0] = yield* colorAt(`${folder}/revised.mp4`, 10)
        expect(red).toBeGreaterThan(150)
        expect(blue).toBeLessThan(80)
        // The crossing as the first render drew it.
        expect(yield* colorAt(`${folder}/revised.mp4`, 80)).toEqual(yield* colorAt(`${folder}/first.mp4`, 80))
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.live(
    "encodes again the segments on both sides of one it kept",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const cache = `${folder}/cache`
        const render = (output: string) =>
          corte(folder, cache, ["render", "Film.ts", "--output", output, "--incremental"])
        yield* fs.writeFileString(`${folder}/Film.ts`, film("#2060C0", true))
        const first = yield* render("first.mp4")
        expect(first.code).toBe(0)
        expect(segmentsOf(first.answer).incremental.segments.count).toBeGreaterThanOrEqual(3)

        // The colour of the first and last shots changes: the crossing between them is joined as kept.
        yield* fs.writeFileString(`${folder}/Film.ts`, film("#C03020", true))
        const revised = yield* render("revised.mp4")
        expect(revised.code).toBe(0)
        const { segments } = segmentsOf(revised.answer).incremental
        expect(segments.reused).toBeGreaterThanOrEqual(1)
        expect(segments.encoded).toBeGreaterThanOrEqual(2)
        for (const frame of [10, 134]) {
          const [red = 0, , blue = 0] = yield* colorAt(`${folder}/revised.mp4`, frame)
          expect(red, `frame ${frame}`).toBeGreaterThan(150)
          expect(blue, `frame ${frame}`).toBeLessThan(80)
        }
        expect(yield* colorAt(`${folder}/revised.mp4`, 80)).toEqual(yield* colorAt(`${folder}/first.mp4`, 80))
        expect(yield* streamsOf(`${folder}/revised.mp4`)).toEqual(yield* streamsOf(`${folder}/first.mp4`))
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )
})
