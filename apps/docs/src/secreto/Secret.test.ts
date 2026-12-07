import { assert, describe, it } from "@effect/vitest"
import { effects, left, level, lines, poked, splice, uncut, untouched } from "./Secret.ts"

const opened = { ...untouched, loaded: true }

describe("the secret path", () => {
  it("stacks the effects as pokes are found, each on from its own poke or its level", () => {
    assert.deepStrictEqual(effects(opened), { eyes: false, tiny: false, links: 0, title: false, signed: false })
    // The seal alone: its own effect, and the eyes, since one poke is level 1.
    const seal = poked(opened, "seal")
    assert.deepStrictEqual(effects(seal), { eyes: true, tiny: false, links: 0, title: true, signed: false })
    const all = poked(poked(poked(seal, "logo"), "hero"), "moth")
    assert.strictEqual(level(all), 4)
    assert.deepStrictEqual(effects(all), { eyes: true, tiny: true, links: 2, title: true, signed: false })
  })

  it("is clean once spliced, until a poke is done again, and that poke only", () => {
    const all = (["logo", "hero", "moth", "seal"] as const).reduce(poked, opened)
    const spliced = splice(all)
    assert.strictEqual(level(spliced), 5)
    assert.deepStrictEqual(effects(spliced), { eyes: false, tiny: false, links: 0, title: false, signed: true })
    const again = poked(spliced, "logo")
    assert.deepStrictEqual(effects(again), { eyes: true, tiny: false, links: 0, title: false, signed: true })
    // Done twice, a poke is found once.
    assert.deepStrictEqual(poked(again, "logo").found, ["logo", "hero", "moth", "seal"])
  })

  it("counts every poke done, for the parts that play one as it happens", () => {
    const twice = poked(poked(opened, "seal"), "seal")
    assert.strictEqual(twice.done, 2)
    assert.strictEqual(twice.last, "seal")
    assert.strictEqual(uncut(twice).done, 2)
    assert.deepStrictEqual(uncut(twice).found, [])
  })

  it("nudges toward the next poke still to find, and stops once all are found", () => {
    const logo = poked(opened, "logo")
    assert.deepStrictEqual(left(logo), ["hero", "moth", "seal"])
    assert.deepStrictEqual(
      lines(logo, "logo").map((line) => line.text),
      ["now I can see you.", "ps. I'm on the stage, waiting for you. poke me."],
    )
    const all = (["logo", "hero", "moth", "seal"] as const).reduce(poked, opened)
    assert.strictEqual(lines(all, "seal").length, 1)
  })
})
