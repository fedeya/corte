import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { spaceReady } from "../../../tests/space-support.ts"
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
  const answer: unknown = JSON.parse(out)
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
    "delivers the same selected audio with cached frames and multiple processes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        yield* fs.writeFileString(`${folder}/Film.ts`, film("#2060C0"))
        const render = Effect.fnUntraced(function* (name: string, flags: ReadonlyArray<string>) {
          const output = `${folder}/${name}.mp4`
          const run = yield* corte(folder, `${folder}/cache`, [
            "render",
            "Film.ts",
            "--output",
            output,
            "--range",
            "18:90",
            ...flags,
          ])
          expect(run.code, JSON.stringify(run.answer)).toBe(0)
          expect(run.answer).toMatchObject({ concurrency: flags.includes("--concurrency") ? 2 : expect.any(Number) })
          return yield* spawner.string(
            ChildProcess.make("ffmpeg", [
              "-v",
              "error",
              "-i",
              output,
              "-map",
              "0:a:0",
              "-c:a",
              "copy",
              "-f",
              "hash",
              "-",
            ]),
          )
        })
        const level = ["--loudness", "-23"]
        const expected = yield* render("plain", level)
        expect(yield* render("first", ["--incremental"])).not.toEqual(expected)
        expect(yield* render("cached", ["--incremental", ...level])).toEqual(expected)
        expect(yield* render("workers", ["--processes", "2", ...level])).toEqual(expected)
        expect(yield* render("both", ["--incremental", "--processes", "2", "--concurrency", "2", ...level])).toEqual(
          expected,
        )
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.live.skipIf(!spaceReady)(
    "reuses a 3D screen and redraws just the frames whose drawing changed",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const render = (output: string) =>
          corte(folder, `${folder}/cache`, [
            "render",
            "Film.ts",
            "--output",
            output,
            "--incremental",
            "--processes",
            "1",
          ])
        const revise = (color: string) =>
          fs.writeFileString(
            `${folder}/Film.ts`,
            `
        import { Film, Space, Video } from "corte-video"
        const screen = Space.tags
        const Card = Video.view({ name: "Card", reads: { time: Video.Time }, view: h => {
          const texture = Video.texture({ width: 32, height: 32 },
            h.rect.geometry({ width: 32, height: 32 }).style({ fill: Video.frame(h.reads.time) === 0 ? "${color}" : "#00ff00" }))
          return h.space(screen.world.camera({ position: [0, 0, 2], projection: { kind: "perspective", fov: 35 } })
            .children(screen.plane.material({ texture, unlit: true })))
        } })
        export default Film.entry(Film.make({
          video: { width: 160, height: 90, fps: 10 },
          timeline: () => Film.shot(Card, { length: "1 second" })
        }))
      `,
          )
        yield* revise("#ff0000")
        const first = yield* render("red.mp4")
        expect(first.code, JSON.stringify(first.answer)).toBe(0)
        expect((yield* colorAt(`${folder}/red.mp4`, 0))[0]).toBeGreaterThan(240)
        expect((yield* render("same.mp4")).answer).toMatchObject({ incremental: { segments: { framesReused: 10 } } })
        yield* revise("#0000ff")
        expect((yield* render("blue.mp4")).answer).toMatchObject({
          incremental: { hits: 9, misses: 1, segments: { reused: 0 } },
        })
        expect((yield* colorAt(`${folder}/blue.mp4`, 0))[2]).toBeGreaterThan(240)
        expect((yield* colorAt(`${folder}/blue.mp4`, 1))[1]).toBeGreaterThan(240)
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.live(
    "records changing list and grid buffers and reuses the resulting video across processes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const render = (output: string) =>
          corte(folder, `${folder}/cache`, ["render", "Film.ts", "--output", output, "--incremental"])
        yield* fs.writeFileString(
          `${folder}/Film.ts`,
          [
            'import { Film, Pixels, Video } from "corte-video"',
            'const color = Pixels.input.list("color", { size: 3, max: 1 })',
            'const gain = Pixels.input.grid("gain", { dimensions: 1 })',
            'const Solid = Pixels.source("Solid", { sksl: Pixels.sksl`half4 main(float2 p) { return half4(${color.load}(0), 1.); }` })',
            'const Darken = Pixels.filter("Darken", { sksl: Pixels.sksl`half4 main(float2 p) { return layer.eval(p)*half4(1., ${gain.load}(0), 1., 1.); }` })',
            'const Card = Video.view({ name: "Card", reads: { time: Video.Time }, view: h => {',
            "  const first = Video.frame(h.reads.time) < 5",
            "  const levels = Pixels.grid([first ? 0 : 1], { cells: [1], low: [0], high: [1] })",
            "  const rgb = Pixels.list(first ? [1, 1, 0] : [0, 1, 1], { size: 3 })",
            "  return h.layer.style({ filters: [Darken.with({ gain: levels })] })",
            "    .children(h.pixels.source(Solid.with({ color: rgb })))",
            "} })",
            "export default Film.entry(Film.make({ video: { width: 160, height: 90, fps: 10 },",
            '  timeline: () => Film.shot(Card, { length: "1 second" }) }))',
          ].join("\n"),
        )
        const first = yield* render("first.mp4")
        expect(first.code, JSON.stringify(first.answer)).toBe(0)
        const [r, g] = yield* colorAt(`${folder}/first.mp4`, 0)
        const [red, green, blue] = yield* colorAt(`${folder}/first.mp4`, 9)
        expect(r).toBeGreaterThan(240)
        expect(g).toBeLessThan(12)
        expect(red).toBeLessThan(12)
        expect(green).toBeGreaterThan(240)
        expect(blue).toBeGreaterThan(240)
        expect((yield* render("same.mp4")).answer).toMatchObject({ incremental: { segments: { framesReused: 10 } } })
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.live(
    "reuses a recorded shader source until its program changes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const render = (output: string) =>
          corte(folder, `${folder}/cache`, ["render", "Film.ts", "--output", output, "--incremental"])
        const revise = (color: string) =>
          fs.writeFileString(
            `${folder}/Film.ts`,
            `
        import { Schema } from "effect"
        import { Film, Pixels, Video } from "corte-video"
        const Wash = Pixels.source("Wash", {
          params: Schema.Struct({}),
          sksl: Pixels.sksl\`half4 main(float2 p) { return half4(${color}, 1); }\`
        })
        const Card = Video.view({ name: "Card", view: h => h.pixels.source(Wash.with({})) })
        export default Film.entry(Film.make({
          video: { width: 160, height: 90, fps: 10 },
          timeline: () => Film.shot(Card, { length: "1 second" })
        }))
      `,
          )
        yield* revise("1, 0, 0")
        const first = yield* render("red.mp4")
        expect(first.code, JSON.stringify(first.answer)).toBe(0)
        expect((yield* colorAt(`${folder}/red.mp4`, 0))[0]).toBeGreaterThan(240)
        expect((yield* render("same.mp4")).answer).toMatchObject({ incremental: { segments: { framesReused: 10 } } })
        yield* revise("0, 0, 1")
        expect((yield* render("blue.mp4")).answer).toMatchObject({ incremental: { segments: { reused: 0 } } })
        expect((yield* colorAt(`${folder}/blue.mp4`, 0))[2]).toBeGreaterThan(240)
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.live(
    "checks a shader filter's bound program and reach before reusing a segment",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const render = (output: string) =>
          corte(folder, `${folder}/cache`, ["render", "Film.ts", "--output", output, "--incremental"])
        const revise = (channels: string, reach: number) =>
          fs.writeFileString(
            `${folder}/Film.ts`,
            `
        import { Schema } from "effect"
        import { Film, Pixels, Scene, Video } from "corte-video"
        const Tint = Pixels.filter("Tint", {
          params: Schema.Struct({ ink: Scene.Color, gain: Schema.Tuple([Schema.Finite, Schema.Finite]) }),
          reach: () => ${reach},
          sksl: Pixels.sksl\`half4 main(float2 p) { half a = layer.eval(p).a; return half4(half3(ink.${channels} * gain.x + gain.y) * a, a); }\`
        })
        const Card = Video.view({
          name: "Card",
          view: h => h.layer.geometry({ width: 160, height: 90 })
            .style({ filters: [Tint.with({ ink: "#FF0000", gain: [1, 0] })] })
            .children(h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#FFFFFF" }))
        })
        export default Film.entry(Film.make({
          video: { width: 160, height: 90, fps: 10 },
          timeline: () => Film.shot(Card, { length: "1 second" })
        }))
      `,
          )
        yield* revise("rgb", 0)
        const first = yield* render("red.mp4")
        expect(first.code, JSON.stringify(first.answer)).toBe(0)
        expect((yield* colorAt(`${folder}/red.mp4`, 0))[0]).toBeGreaterThan(240)
        expect((yield* render("same.mp4")).answer).toMatchObject({ incremental: { segments: { framesReused: 10 } } })
        yield* revise("bgr", 0)
        expect((yield* render("blue.mp4")).answer).toMatchObject({ incremental: { segments: { reused: 0 } } })
        expect((yield* colorAt(`${folder}/blue.mp4`, 0))[2]).toBeGreaterThan(240)
        yield* revise("bgr", 2)
        expect((yield* render("wider.mp4")).answer).toMatchObject({ incremental: { segments: { reused: 0 } } })
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

  it.live(
    "redraws a custom filter when only its implementation changes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })
        const render = (output: string) =>
          corte(folder, `${folder}/cache`, ["render", "Film.ts", "--output", output, "--incremental"])
        const revise = (color: string) =>
          fs.writeFileString(
            `${folder}/Film.ts`,
            `
        import { Schema } from "effect"
        import { Film, Pixels, Video } from "corte-video"
        const ink = [${color}, 255]
        const Tint = Pixels.filter("Tint", {
          params: Schema.Struct({}),
          draw: ({ rgba }) => {
            for (let i = 0; i < rgba.length; i += 4) rgba.set(ink, i)
          }
        })
        const Card = Video.view({
          name: "Card",
          view: h => h.layer.geometry({ width: 160, height: 90 }).style({ filters: [Tint.with({})] }).children(h.group.style({ fill: "#ffffff" }))
        })
        export default Film.entry(Film.make({
          video: { width: 160, height: 90, fps: 10 },
          timeline: () => Film.shot(Card, { length: "1 second" })
        }))
      `,
          )
        yield* revise("255, 0, 0")
        expect((yield* render("first.mp4")).code).toBe(0)
        expect((yield* colorAt(`${folder}/first.mp4`, 0))[0]).toBeGreaterThan(240)
        yield* revise("0, 0, 255")
        const revised = yield* render("blue.mp4")
        expect(revised.answer).toMatchObject({ incremental: { segments: { reused: 0 } } })
        expect((yield* colorAt(`${folder}/blue.mp4`, 0))[2]).toBeGreaterThan(240)
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )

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
          firstFrameMs: expect.any(Number),
          sustainedFps: expect.any(Number),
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
        expect(second.answer).not.toHaveProperty("firstFrameMs")
        expect(second.answer).not.toHaveProperty("sustainedFps")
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
        expect(revised.answer).toMatchObject({ firstFrameMs: expect.any(Number), incremental: { hits: 47, misses: 1 } })
        expect(revised.answer).not.toHaveProperty("sustainedFps")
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
