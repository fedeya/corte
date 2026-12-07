import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Command, Component, Router } from "effect/ui"
import { Story } from "effect/ui/testing"
import { SiteRoute } from "../routes.ts"
import { routeOf } from "./cut/door.ts"
import {
  chipsOf,
  ClickKey,
  CUT,
  FinePointer,
  FRAME,
  INSTALL,
  LISTEN,
  pretty,
  reply,
  UnderMessage,
  UnderNoDeps,
} from "./Under.ts"

describe("Under", () => {
  it("answers what's typed as the terminal reads it", () => {
    assert.strictEqual(reply(FRAME), "frame")
    assert.strictEqual(reply("  corte   listen can.ts"), "listen")
    assert.strictEqual(reply("npm install corte"), "install")
    assert.strictEqual(reply(INSTALL), "install")
    assert.strictEqual(reply("corte --help"), "corte")
    assert.strictEqual(reply(CUT), "cut")
    assert.strictEqual(reply("corte cut"), "cut")
    assert.strictEqual(reply("CAT can.ts"), "cat can")
    assert.strictEqual(reply("sudo rm -rf /"), "sudo")
    assert.strictEqual(reply("ls -la"), "unknown")
  })

  it("prints JSON as a reader wants it: flat arrays and objects on one line", () => {
    assert.deepStrictEqual(pretty({ size: [1440, 1050], shows: [{ view: "Stage", lit: "one spot" }] }), [
      "{",
      '  "size": [1440, 1050],',
      '  "shows": [',
      '    { "view": "Stage", "lit": "one spot" }',
      "  ]",
      "}",
    ])
  })

  it("offers the way up once the reader has looked or listened, lit once both", () => {
    const labels = (ran: Parameters<typeof chipsOf>[0]) => chipsOf(ran).map((chip) => chip.label)
    assert.deepStrictEqual(labels([]), ["help", FRAME, LISTEN, "ls"])
    // Clac's own command comes up once help has shown it.
    assert.deepStrictEqual(labels(["help", "frame"]), [FRAME, LISTEN, "ls", CUT, INSTALL])
    assert.isTrue(chipsOf(["frame", "listen"]).at(-1)?.glow)
  })

  it.effect("leaves for the home, or for the cut's door", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(UnderNoDeps, {})
      const home = Router.push(SiteRoute, SiteRoute.Home()).pipe(Command.asNoop)
      s.send(UnderMessage.Left({ to: "home" }))
        .expectExact(home)
        .resolve(home, "navigated")
      const cut = Router.push(SiteRoute, routeOf(1)).pipe(Command.asNoop)
      s.send(UnderMessage.Left({ to: "cut" }))
        .expectExact(cut)
        .resolve(cut, "navigated")
    }),
  )

  it.effect("runs one command at a time, and what's typed while Clac talks waits for him", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(UnderNoDeps, {})
      assert.deepStrictEqual(s.subscriptions, ["intro"])
      s.send(UnderMessage.Typed({ value: "whoami" })).resolve(ClickKey, Component.noop)
      s.send(UnderMessage.Submitted())
      assert.deepStrictEqual(s.model.queue, ["whoami"])
      assert.strictEqual(s.model.draft, "")
      s.send(UnderMessage.Arrived()).expectExact(FinePointer).resolve(FinePointer, Component.noop)
      assert.deepStrictEqual(s.model.running, { id: 1, command: "whoami" })
      assert.deepStrictEqual(s.subscriptions, ['run:1,"whoami"'])
      s.send(UnderMessage.ChoseChip({ label: "ls" }))
      assert.deepStrictEqual(s.model.queue, ["ls"])
      s.send(UnderMessage.Finished())
      assert.deepStrictEqual(s.model.running, { id: 2, command: "ls" })
      s.send(UnderMessage.Finished())
      assert.deepStrictEqual(s.model.ran, ["ls"])
      assert.deepStrictEqual(s.model.history, ["whoami", "ls"])
      s.send(UnderMessage.PressedArrow({ key: "ArrowUp" })).send(UnderMessage.PressedArrow({ key: "ArrowUp" }))
      assert.strictEqual(s.model.draft, "whoami")
    }),
  )
})
