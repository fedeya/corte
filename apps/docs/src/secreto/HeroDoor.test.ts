import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Command, Component, Router } from "effect/ui"
import { Story } from "effect/ui/testing"
import { SiteRoute } from "../routes.ts"
import { Follow, HeroDoorMessage, HeroDoorNoDeps, Jump, LightsDown, PlayHeroSound } from "./HeroDoor.ts"
import { Say } from "./marks.ts"
import { lines, poked, Secreto, untouched } from "./Secret.ts"

const opened = { ...untouched, loaded: true }
const at = { x: 900, y: 480 }

describe("HeroDoor", () => {
  it.effect("flinches wider each poke, and on the third his face flashes and he jumps out, every time", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(HeroDoorNoDeps, { still: "stage" })
      s.shared(Secreto, opened)
      for (const times of [1, 2]) {
        s.send(HeroDoorMessage.PokedClac(at))
          .expectExact(PlayHeroSound.make({ sound: "boing", times }))
          .resolve(PlayHeroSound, Component.noop)
      }
      s.send(HeroDoorMessage.PokedClac(at)).expectExact(
        PlayHeroSound.make({ sound: "boing", times: 3 }),
        PlayHeroSound.make({ sound: "sting", times: 1 }),
        Jump,
      )
      assert.strictEqual(s.model.act, "known")
      s.resolve(PlayHeroSound, Component.noop).resolve(PlayHeroSound, Component.noop)
      const found = poked(opened, "hero")
      s.resolve(Jump, HeroDoorMessage.JumpedOut())
        .expectExact(
          PlayHeroSound.make({ sound: "leap", times: 1 }),
          Secreto.set(found),
          Say.make({ lines: lines(found, "hero") }),
          Follow,
        )
        .resolve(PlayHeroSound, Component.noop)
        .resolve(Secreto.set(found), Component.noop)
        .resolve(Say, Component.noop)
      // Poked while he's out: nothing more.
      s.keepPending(Follow).send(HeroDoorMessage.PokedClac(at))
      assert.strictEqual(s.model.poked, 3)
      s.resolve(Follow, HeroDoorMessage.FollowedClac()).expectExact(
        PlayHeroSound.make({ sound: "lightsDown", times: 1 }),
        LightsDown,
      )
      assert.strictEqual(s.model.act, "following")
      assert.deepStrictEqual(s.model.from, at)
      // Down to the terminal, and the door closes behind, ready to open again.
      const under = Router.push(SiteRoute, SiteRoute.Under()).pipe(Command.asNoop)
      s.resolve(PlayHeroSound, Component.noop)
        .resolve(LightsDown, HeroDoorMessage.WentUnder())
        .expectExact(under)
        .resolve(under, "navigated")
      assert.strictEqual(s.model.act, "closed")
    }),
  )

  it.effect("starts counting again once the poking rests", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(HeroDoorNoDeps, { still: "known" })
      s.shared(Secreto, opened)
      s.send(HeroDoorMessage.PokedClac(at)).resolve(PlayHeroSound, Component.noop)
      assert.deepStrictEqual(s.subscriptions, ["rest:1"])
      s.send(HeroDoorMessage.RestedClac())
      assert.strictEqual(s.model.pokes, 0)
      assert.deepStrictEqual(s.subscriptions, [])
    }),
  )
})
