import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, Stdio } from "effect"
import { fixturePath, readFixture } from "./source.ts"

// Plays a fixture to standard output in real time, as an agent's hook would send its events,
// without their times: the host stamps each line as it arrives.
//   bun examples/live/send.ts [fixture.jsonl] [--loop] | bun examples/live/main.ts

const main = Effect.gen(function* () {
  const args = yield* (yield* Stdio.Stdio).args
  const file = args.find((arg) => !arg.startsWith("--")) ?? fixturePath
  const loop = args.includes("--loop")
  const events = yield* readFixture(file)
  const length = Math.ceil(Math.max(0, ...events.map((event) => event.at)) + 5)
  for (let round = 0; ; round++) {
    let clock = 0
    for (const event of events) {
      if (event.at > clock) yield* Effect.sleep(`${(event.at - clock) * 1000} millis`)
      clock = event.at
      yield* Console.log(JSON.stringify({ type: event.kind }))
    }
    if (!loop) return
    yield* Effect.sleep(`${(length - clock) * 1000} millis`)
    yield* Console.error(`fixture played ${round + 1} times`)
  }
}).pipe(Effect.provide(BunServices.layer))

BunRuntime.runMain(main)
