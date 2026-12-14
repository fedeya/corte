import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { services } from "../../../tests/support.ts"

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
const root = fileURLToPath(new URL("../../..", import.meta.url))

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

const RenderAnswer = Schema.Struct({
  ok: Schema.Literal(true),
  output: Schema.String,
  bytes: Schema.Int,
  bitrateKbps: Schema.Int,
  videoBitrateKbps: Schema.optionalKey(Schema.Int),
  incremental: Schema.optionalKey(
    Schema.Struct({ segments: Schema.Struct({ count: Schema.Int, reused: Schema.Int, encoded: Schema.Int }) }),
  ),
})

const filmSource = [
  'import { Effect } from "effect"',
  'import { Film, Filters, Video } from "corte-video"',
  "const Grain = Video.view({",
  '  name: "Grain",',
  "  reads: { time: Video.Time },",
  "  view: (h) =>",
  "    h.layer",
  "      .geometry({ width: 160, height: 90 })",
  "      .style({",
  "        filters: [Filters.Grain.with({ amount: 0.45, seed: Video.frame(h.reads.time) })],",
  "      })",
  "      .children(h.rect.geometry({ width: 160, height: 90 }).style({ fill: '#224466' })),",
  "})",
  "export default Film.entry(",
  "  Film.make({",
  "    video: { width: 160, height: 90, fps: 10 },",
  '    timeline: () => Film.shot(Grain, Effect.sleep("1.5 seconds")),',
  "  }),",
  ")",
].join("\n")

describe("corte render --crf and --max-bitrate (#349)", { timeout: 60_000 }, () => {
  it.live(
    "reports bytes and bitrateKbps, lowers bitrate with --crf and --max-bitrate, and isolates incremental segments",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        yield* fs.makeDirectory(path.join(root, "out"), { recursive: true })
        const directory = yield* fs.makeTempDirectoryScoped({
          directory: path.join(root, "out"),
          prefix: "corte-render-quality-",
        })
        const cache = path.join(directory, "cache")
        const film = path.join(directory, "Film.ts")
        yield* fs.writeFileString(film, filmSource)

        const first = yield* corte(root, cache, [
          "render",
          film,
          "--output",
          path.join(directory, "default.mp4"),
          "--incremental",
        ])
        expect(first.code).toBe(0)
        const baseline = yield* Schema.decodeUnknownEffect(RenderAnswer)(first.answer)
        expect(baseline.bytes).toBeGreaterThan(0)
        expect(baseline.bitrateKbps).toBeGreaterThan(0)
        expect(baseline.videoBitrateKbps).toBeGreaterThan(0)
        expect(baseline.incremental?.segments.reused).toBe(0)

        // Explicit default --crf 18 hits the same segment cache entry.
        const same = yield* corte(root, cache, [
          "render",
          film,
          "--output",
          path.join(directory, "crf18.mp4"),
          "--crf",
          "18",
          "--incremental",
        ])
        expect(same.code).toBe(0)
        const reused = yield* Schema.decodeUnknownEffect(RenderAnswer)(same.answer)
        expect(reused.incremental?.segments.reused).toBeGreaterThan(0)

        // Changing --crf or adding --max-bitrate must re-encode instead of reusing CRF 18 segments.
        const smaller = yield* corte(root, cache, [
          "render",
          film,
          "--output",
          path.join(directory, "small.mp4"),
          "--crf",
          "32",
          "--max-bitrate",
          "300k",
          "--incremental",
        ])
        expect(smaller.code).toBe(0)
        const capped = yield* Schema.decodeUnknownEffect(RenderAnswer)(smaller.answer)
        expect(capped.incremental?.segments.reused).toBe(0)
        expect(capped.bytes).toBeLessThan(baseline.bytes)
        expect(capped.bitrateKbps).toBeLessThan(baseline.bitrateKbps)
      }).pipe(Effect.provide(services)),
  )

  it.live("rejects unsupported format/option combinations cleanly before preparing the film", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.makeDirectory(path.join(root, "out"), { recursive: true })
      const directory = yield* fs.makeTempDirectoryScoped({
        directory: path.join(root, "out"),
        prefix: "corte-render-quality-err-",
      })
      const cache = path.join(directory, "cache")
      const film = path.join(directory, "Film.ts")
      yield* fs.writeFileString(film, filmSource)

      const gifCrf = yield* corte(root, cache, [
        "render",
        film,
        "--output",
        path.join(directory, "out.gif"),
        "--crf",
        "24",
      ])
      expect(gifCrf.code).not.toBe(0)
      expect(gifCrf.answer).toMatchObject({
        ok: false,
        code: "encoder_error",
        reason: "unsupported_encoding_option_error",
      })

      const wavBitrate = yield* corte(root, cache, [
        "render",
        film,
        "--output",
        path.join(directory, "out.wav"),
        "--max-bitrate",
        "12M",
      ])
      expect(wavBitrate.code).not.toBe(0)
      expect(wavBitrate.answer).toMatchObject({
        ok: false,
        code: "encoder_error",
        reason: "unsupported_encoding_option_error",
      })

      const unitless = yield* corte(root, cache, [
        "render",
        film,
        "--output",
        path.join(directory, "out.mp4"),
        "--max-bitrate",
        "12",
      ])
      expect(unitless.code).not.toBe(0)
      expect(unitless.answer).toMatchObject({ ok: false, code: "invalid_invocation" })
    }).pipe(Effect.provide(services)),
  )
})
