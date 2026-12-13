import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Option, type Schema, Stdio, Stream } from "effect"
import { Command } from "effect/cli"
import { sourceArgs } from "../src/flags.ts"
import { watchArgs } from "../src/preview/server.ts"
import { services } from "../../../tests/support.ts"

// Exercise the real flag parser, including the single dash and the --input=value spelling.
const read = Effect.fnUntraced(function* (
  args: ReadonlyArray<string>,
  stdin: Stream.Stream<Uint8Array> = Stream.empty,
) {
  let seen: Option.Option<Schema.Json> | undefined
  const command = Command.make("read", { input: sourceArgs.input }, ({ input }) =>
    Effect.sync(() => {
      seen = input
    }),
  )
  yield* Command.runWith(command, { version: "test", renderErrors: false })(args).pipe(
    Effect.provide(Stdio.layerTest({ stdin })),
  )
  return seen
})

it.effect("reads the same JSON inline, from a file and from a UTF-8 stream split inside a character", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const file = yield* fs.makeTempFileScoped({ suffix: " props.json" })
    const props = { title: "🎬", vertical: true }
    const json = JSON.stringify(props)
    yield* fs.writeFileString(file, json)
    const bytes = new TextEncoder().encode(json)
    const split = bytes.indexOf(0xf0) + 1
    const chunks = Stream.make(bytes.slice(0, split), bytes.slice(split))
    expect(yield* read(["--input", "  " + json])).toEqual(Option.some(props))
    expect(yield* read(["--input", file])).toEqual(Option.some(props))
    expect(yield* read(["--input", "-"], chunks)).toEqual(Option.some(props))
    expect(yield* read(["--input=-"], chunks)).toEqual(Option.some(props))
    expect(yield* read([])).toEqual(Option.none())
    for (const value of [null, false, 0, -42, "title", [1, 2]]) {
      expect(yield* read(["--input", JSON.stringify(value)])).toEqual(Option.some(value))
    }
  }).pipe(Effect.provide(services)),
)

it.effect("names the input source on malformed JSON, empty stdin and missing files", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const file = yield* fs.makeTempFileScoped()
    yield* fs.writeFileString(file, "{")
    const invalid = (value: string) =>
      Effect.flip(read(["--input", value])).pipe(
        Effect.map((error) => (error._tag === "ShowHelp" ? error.errors[0]?.message : error.message)),
      )
    expect(yield* invalid("{oops")).toContain("valid JSON in --input")
    expect(yield* invalid("-")).toContain("valid JSON in stdin")
    expect(yield* invalid(file)).toContain("valid JSON in " + file)
    expect(yield* invalid(file + ".missing")).toContain("File does not exist")
  }).pipe(Effect.provide(services)),
)

it.effect("keeps piped props available across preview restarts until the watcher closes", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const props = { title: "🎬" }
    for (const flag of [["--input", "-"], ["--input=-"]]) {
      const file = yield* Effect.scoped(
        Effect.gen(function* () {
          const args = yield* watchArgs(["preview", "Card.ts", ...flag, "--json"], Option.some(props))
          const path = args[3] ?? ""
          expect(args).toEqual(["preview", "Card.ts", "--input", path, "--json"])
          for (let i = 0; i < 2; i++) expect(yield* read(["--input", path])).toEqual(Option.some(props))
          return path
        }),
      )
      expect(yield* fs.exists(file)).toBe(false)
    }
    const args = ["preview", "Card.ts", "--input", "props.json"]
    expect(yield* watchArgs(args, Option.some(props))).toEqual(args)
  }).pipe(Effect.provide(services)),
)
