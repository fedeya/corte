import { assert, describe, it } from "@effect/vitest"
import { burned, effects, left, level, lines, poked, splice, uncut, untouched } from "./Secret.ts"

const opened = { ...untouched, loaded: true }
const hole = { x: 0.6, y: 0.3, r: 0.085, seed: 42 }

describe("the secret path", () => {
  it("stacks the effects as pokes are found, each on from its own poke or its level", () => {
    const none = { eyes: false, tiny: false, links: 0, title: false, signed: false, scar: false }
    assert.deepStrictEqual(effects(opened), none)
    // The seal alone: its own effect, and the eyes, since one poke is level 1.
    const seal = poked(opened, "seal")
    assert.deepStrictEqual(effects(seal), { ...none, eyes: true, title: true })
    const all = burned(poked(poked(seal, "logo"), "hero"), hole)
    assert.strictEqual(level(all), 4)
    assert.deepStrictEqual(effects(all), { ...none, eyes: true, tiny: true, links: 2, title: true, scar: true })
  })

  it("is clean once spliced, until a poke is done again, and that poke only", () => {
    const all = burned((["logo", "hero", "seal"] as const).reduce(poked, opened), hole)
    const spliced = splice(all)
    assert.strictEqual(level(spliced), 5)
    const clean = { eyes: false, tiny: false, links: 0, title: false, signed: true, scar: false }
    assert.deepStrictEqual(effects(spliced), clean)
    const again = poked(spliced, "logo")
    assert.deepStrictEqual(effects(again), { ...clean, eyes: true })
    // The moth caught again burns the film again, a new hole where it was.
    const burnedAgain = burned(spliced, { ...hole, x: 0.2 })
    assert.deepStrictEqual(effects(burnedAgain), { ...clean, links: 2, scar: true })
    assert.strictEqual(burnedAgain.hole?.x, 0.2)
    assert.isNull(uncut(burnedAgain).hole)
    // Done twice, a poke is found once.
    assert.deepStrictEqual(poked(again, "logo").found, ["logo", "hero", "seal", "moth"])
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
