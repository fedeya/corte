import { expect, it } from "@effect/vitest"
import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { release } from "../scripts/publish.ts"

const linux = { directory: "linux", spec: "linux@1.0.0" }
const mac = { directory: "mac", spec: "mac@1.0.0" }
const library = { directory: "dist", spec: "film@1.0.0" }

it.effect("submits the natives together and waits for every version before publishing the library", () =>
  Effect.gen(function* () {
    const sent: Array<string> = []
    const listed = new Set<string>()
    const fiber = yield* Effect.forkChild(
      release([linux, mac], library, {
        listed: (spec) => Effect.sync(() => listed.has(spec)),
        publish: (directory) =>
          Effect.sync(() => {
            sent.push(directory)
            return true
          }),
      }),
    )
    yield* TestClock.adjust("1 second")
    expect(sent).toEqual(["linux", "mac"])
    listed.add(mac.spec)
    yield* TestClock.adjust("30 seconds")
    expect(sent).toEqual(["linux", "mac"])
    listed.add(linux.spec)
    yield* TestClock.adjust("30 seconds")
    expect(sent).toEqual(["linux", "mac", "dist"])
    expect(fiber.pollUnsafe()).toBeUndefined()
    listed.add(library.spec)
    yield* TestClock.adjust("30 seconds")
    yield* Fiber.join(fiber)
  }),
)

it.effect("skips already listed versions and stops if a native version never appears", () =>
  Effect.gen(function* () {
    const sent: Array<string> = []
    const fiber = yield* Effect.forkChild(
      Effect.flip(
        release([linux, mac], library, {
          listed: (spec) => Effect.succeed(spec === mac.spec),
          publish: (directory) =>
            Effect.sync(() => {
              sent.push(directory)
              return true
            }),
        }),
      ),
    )
    yield* TestClock.adjust("21 minutes")
    expect((yield* Fiber.join(fiber)).message).toContain(linux.spec)
    expect(sent).toEqual(["linux"])
  }),
)
