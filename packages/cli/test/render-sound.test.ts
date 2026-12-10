import { fileURLToPath } from "node:url"
import { describe, expect, it } from "@effect/vitest"
import { Effect, FileSystem, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { services } from "../../../tests/support.ts"

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url))
const root = fileURLToPath(new URL("../../..", import.meta.url))
// Nine seconds at 30 fps: kicks on the beat, then shots in silence.
const fixture = fileURLToPath(new URL("./fixtures/rhythm.ts", import.meta.url))

/** Runs corte in `cwd`: its JSON answer, and how it exited. */
const corte = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const child = yield* spawner.spawn(
    ChildProcess.make(process.execPath, [cli, ...args, "--json"], {
      cwd,
      stdin: "ignore",
      stderr: "ignore",
      // An invalid device setting makes any attempt to configure Skia fail.
      env: { CORTE_RASTER_DEVICE: "unused" },
      extendEnv: true,
    }),
  )
  const out = yield* child.stdout.pipe(Stream.decodeText(), Stream.mkString)
  const code = yield* child.exitCode
  const answer: unknown = JSON.parse(out.trim().split("\n").at(-1) ?? "null")
  return { answer, code: Number(code) }
}, Effect.scoped)

/** A WAV's length in seconds, from its header: its data's bytes over its bytes a second. */
const secondsOf = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const byteRate = view.getUint32(28, true)
  let at = 12
  while (at + 8 <= bytes.byteLength) {
    const id = String.fromCharCode(...bytes.subarray(at, at + 4))
    const size = view.getUint32(at + 4, true)
    if (id === "data") return size / byteRate
    at += 8 + size + (size % 2)
  }
  return Number.NaN
}

describe("corte render to a WAV", () => {
  it.live(
    "writes the film's sound alone, a span of it, and refuses it with --silent",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        yield* fs.makeDirectory(`${root}/out`, { recursive: true })
        const folder = yield* fs.makeTempDirectoryScoped({ directory: `${root}/out` })

        const whole = yield* corte(folder, ["render", fixture, "--output", "mix.wav"])
        expect(whole).toMatchObject({ code: 0, answer: { ok: true, output: `${folder}/mix.wav`, seconds: 9 } })
        expect(secondsOf(yield* fs.readFile(`${folder}/mix.wav`))).toBeCloseTo(9, 3)

        const part = yield* corte(folder, ["render", fixture, "--output", "part.wav", "--range", "0:90"])
        expect(part).toMatchObject({ code: 0, answer: { ok: true, seconds: 3 } })
        expect(secondsOf(yield* fs.readFile(`${folder}/part.wav`))).toBeCloseTo(3, 3)

        const silent = yield* corte(folder, ["render", fixture, "--output", "none.wav", "--silent"])
        expect(silent.code).not.toBe(0)
        expect(silent.answer).toMatchObject({ ok: false, code: "no_sound_to_write_error" })
        expect(yield* fs.exists(`${folder}/none.wav`)).toBe(false)
      }).pipe(Effect.scoped, Effect.provide(services)),
    120_000,
  )
})
