import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Command, Component, Router } from "effect/ui"
import { Story } from "effect/ui/testing"
import { SiteRoute } from "../routes.ts"
import { routeOf } from "./cut/door.ts"
import { Say } from "./marks.ts"
import { darkAt, MothMessage, MothNoDeps, PlayMothSound, reel } from "./Moth.ts"
import { burned, lines, Secreto, untouched } from "./Secret.ts"

const opened = { ...untouched, loaded: true }
const at = { x: 610, y: 280 }
const hole = { x: 0.41, y: 0.24, r: 0.085, seed: 7 }

describe("Moth", () => {
  it.effect("caught, burns the picture once, keeps the hole and comes back, every time", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(MothNoDeps, { dark: null, film: true, still: false })
      s.shared(Secreto, opened)
      s.send(MothMessage.CaughtMoth(at)).expectExact(PlayMothSound.make({ sound: "burn" }))
      assert.deepStrictEqual(s.model.burning, at)
      s.resolve(PlayMothSound, Component.noop)
      // Caught again while the picture burns: one burn at a time.
      s.send(MothMessage.CaughtMoth({ x: 0, y: 0 }))
      assert.deepStrictEqual(s.model.burning, at)
      const found = burned(opened, hole)
      // Burned: the hole kept, Clac's line, and the cut's door, every time.
      const door = Router.push(SiteRoute, routeOf(1)).pipe(Command.asNoop)
      s.send(MothMessage.Burned({ hole }))
        .expectExact(Secreto.set(found), Say.make({ lines: lines(found, "moth") }), door)
        .resolve(Secreto.set(found), Component.noop)
        .resolve(Say, Component.noop)
        .resolve(door, "navigated")
      assert.strictEqual(s.model.burning, null)
      // Back, and caught again: it burns again.
      s.shared(Secreto, found)
      s.send(MothMessage.CaughtMoth(at))
        .expectExact(PlayMothSound.make({ sound: "burn" }))
        .resolve(PlayMothSound, Component.noop)
      const again = { ...hole, seed: 8 }
      const twice = burned(found, again)
      s.send(MothMessage.Burned({ hole: again }))
        .expectExact(Secreto.set(twice), Say.make({ lines: lines(twice, "moth") }), door)
        .resolve(Secreto.set(twice), Component.noop)
        .resolve(Say, Component.noop)
        .resolve(door, "navigated")
    }),
  )

  it("knows the reel's dark stretches by their first still", () => {
    for (const [from, to] of reel.darks) {
      assert.strictEqual(darkAt(from), from)
      assert.strictEqual(darkAt(to), from)
      assert.strictEqual(darkAt(to + 1), null)
    }
    assert.strictEqual(darkAt(0), null)
  })
})
