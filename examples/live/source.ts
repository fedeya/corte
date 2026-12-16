import { Effect, FileSystem, Schema } from "effect"
import * as Match from "./match.ts"

// The event source: JSON lines, `{"type":"TestsPassed"}`, as an agent's hook or a person types
// them. A line in a fixture also says when, `"at": 23`, in match seconds.

const decodeLine = Schema.decodeUnknownEffect(Schema.fromJsonString(Match.Line))

/** One line of input, or why it isn't an event. Blank lines are skipped. */
export const parse = (text: string) => decodeLine(text.trim())

export const fixturePath = new URL("./fixture.jsonl", import.meta.url).pathname

/** A fixture's events, each at the time its line gives, in the order the file lists them. */
export const readFixture = Effect.fn("Live.readFixture")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem
  const text = yield* fs.readFileString(file)
  const lines = text.split("\n").filter((line) => line.trim() !== "")
  return yield* Effect.forEach(lines, (line, seq) =>
    Effect.map(parse(line), ({ type, at }): Match.Event => ({ kind: type, at: at ?? 0, seq })),
  )
})
