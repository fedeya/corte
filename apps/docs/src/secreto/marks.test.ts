import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Component } from "effect/ui"
import { Story } from "effect/ui/testing"
import {
  ClacLogoMessage,
  ClacLogoNoDeps,
  ClacSealMessage,
  ClacSealNoDeps,
  CutAway,
  OpenEyes,
  PlayLogoSound,
  PlaySealSound,
  Say,
  ToTop,
} from "./marks.ts"
import { lines, poked, Secreto, untouched } from "./Secret.ts"

const opened = { ...untouched, loaded: true }

describe("ClacLogo", () => {
  it.effect("opens Clac's eyes on the third knock, and every third after", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ClacLogoNoDeps, { href: "/", home: true })
      s.shared(Secreto, opened)
      for (const times of [1, 2]) {
        s.send(ClacLogoMessage.KnockedLogo())
          .expectExact(PlayLogoSound.make({ sound: "squeak", times }))
          .resolve(PlayLogoSound, Component.noop)
      }
      assert.strictEqual(s.model.knocks, 2)
      s.send(ClacLogoMessage.KnockedLogo()).expectExact(PlayLogoSound.make({ sound: "squeak", times: 3 }), OpenEyes)
      assert.strictEqual(s.model.knocks, 0)
      s.resolve(PlayLogoSound, Component.noop).resolve(OpenEyes, ClacLogoMessage.OpenedEyes())
      assert.isTrue(s.model.opening)
      const found = poked(opened, "logo")
      s.expectExact(
        PlayLogoSound.make({ sound: "whistleUp", times: 1 }),
        Secreto.set(found),
        Say.make({ lines: lines(found, "logo") }),
      )
        .resolve(PlayLogoSound, Component.noop)
        .resolve(Secreto.set(found), Component.noop)
        .resolve(Say, Component.noop)
    }),
  )

  it.effect("starts counting again once the knocking rests", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(ClacLogoNoDeps, { href: "/", home: true })
      s.shared(Secreto, opened)
      s.send(ClacLogoMessage.KnockedLogo()).resolve(PlayLogoSound, Component.noop)
      assert.deepStrictEqual(s.subscriptions, ["rest:1"])
      s.send(ClacLogoMessage.RestedLogo())
      assert.strictEqual(s.model.knocks, 0)
      assert.deepStrictEqual(s.subscriptions, [])
    }),
  )
})

describe("ClacSeal", () => {
  it.effect("signs the title on the third knock, found before or not", () =>
    Effect.gen(function* () {
      const found = poked(opened, "seal")
      const s = yield* Story.make(ClacSealNoDeps, { href: "/" })
      s.shared(Secreto, found)
      for (const times of [1, 2]) {
        s.send(ClacSealMessage.KnockedSeal())
          .expectExact(PlaySealSound.make({ sound: "knock", times, after: 0 }))
          .resolve(PlaySealSound, Component.noop)
      }
      s.send(ClacSealMessage.KnockedSeal())
        .expectExact(PlaySealSound.make({ sound: "knock", times: 3, after: 0 }), CutAway)
        .resolve(PlaySealSound, Component.noop)
        .resolve(CutAway, ClacSealMessage.CutToTitle())
      assert.isTrue(s.model.splicing)
      // Done again: still found once, counted twice.
      const again = poked(found, "seal")
      assert.strictEqual(again.done, 2)
      s.expectExact(
        ToTop,
        Secreto.set(again),
        PlaySealSound.make({ sound: "scratch", times: 1, after: 400 }),
        Say.make({ lines: lines(again, "seal") }),
      )
        .resolve(ToTop, Component.noop)
        .resolve(Secreto.set(again), Component.noop)
        .resolve(PlaySealSound, Component.noop)
        .resolve(Say, Component.noop)
    }),
  )
})
