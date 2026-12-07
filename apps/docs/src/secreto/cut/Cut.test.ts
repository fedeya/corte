import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { Command, Component, Router } from "effect/ui"
import { Story } from "effect/ui/testing"
import { SiteRoute } from "../../routes.ts"
import { poked, Secreto, splice, untouched } from "../Secret.ts"
import { CueCut, CutNoDeps } from "./Cut.ts"
import { cutOf, opensAt, routeOf } from "./door.ts"
import { aside, CutMessage, dealt, hintAt, hints, inOrder, inPlace, landing, moved, swapped } from "./model.ts"

const found = { ...untouched, loaded: true, found: ["logo", "hero", "moth", "seal"] as const }
/** The site's exits, held shut by the cut. */
const shut = 'effect/ui/Router/blocked:"cut"'

describe("the cut's door", () => {
  it("is in the search of the page each take plays on", () => {
    assert.strictEqual(SiteRoute.print(routeOf(1)), "/?corte=cut&take=1")
    assert.strictEqual(SiteRoute.print(routeOf(2)), "/docs/getting-started?corte=cut&take=2")
    assert.strictEqual(SiteRoute.print(routeOf(4)), "/api/cut?corte=cut&take=4")
    for (const take of [1, 2, 3, 4] as const) assert.strictEqual(cutOf(routeOf(take)), take)
    assert.strictEqual(cutOf(SiteRoute.Home()), null)
    assert.strictEqual(cutOf(SiteRoute.Home({ search: { corte: "cut" } })), 1)
    assert.strictEqual(cutOf(SiteRoute.Under()), null)
  })

  it("opens once the fourth poke is found, unless the moth was the fourth or the site is spliced", () => {
    const three = { ...untouched, loaded: true, found: ["logo", "hero", "moth"] as const }
    const four = poked(three, "seal")
    assert.isTrue(opensAt(3, four))
    // Found again later: it opened once.
    assert.isFalse(opensAt(4, poked(four, "seal")))
    // The moth opens it itself.
    const withoutMoth = { ...three, found: ["logo", "hero", "seal"] as const }
    assert.isFalse(opensAt(3, poked(withoutMoth, "moth")))
    assert.isFalse(opensAt(3, poked(splice(three), "seal")))
  })
})

describe("the cutting table", () => {
  it("moves a clip to its place, the others closing up behind it", () => {
    assert.deepStrictEqual(moved(dealt, "title", 0), ["title", "api", "credits", "home", "docs"])
    assert.deepStrictEqual(moved(dealt, "api", 4), ["credits", "home", "title", "docs", "api"])
    // Off the track, or where it is: as it was.
    assert.strictEqual(moved(dealt, "api", -1), dealt)
    assert.strictEqual(moved(dealt, "docs", 5), dealt)
    assert.deepStrictEqual(swapped(dealt, "api", "title"), ["title", "credits", "home", "api", "docs"])
  })

  it("lands a dragged clip on the slot its middle is over", () => {
    // Five clips on 500 px: 100 px a slot.
    assert.strictEqual(landing(4, -200, 500, 5), 2)
    assert.strictEqual(landing(0, 49, 500, 5), 0)
    assert.strictEqual(landing(0, 51, 500, 5), 1)
    assert.strictEqual(landing(2, -1000, 500, 5), 0)
    assert.strictEqual(landing(2, 1000, 500, 5), 4)
    // Not measured yet: it stays.
    assert.strictEqual(landing(3, 120, 0, 5), 3)
  })

  it("makes room for a dragged clip: the ones it passes step aside", () => {
    const shifts = aside(dealt, { clip: "api", x: 0, dx: 210, moved: true }, 500)
    assert.deepStrictEqual([...shifts.values()], [0, -100, -100, 0, 0])
    const back = aside(dealt, { clip: "docs", x: 0, dx: -300, moved: true }, 500)
    assert.deepStrictEqual([...back.values()], [0, 100, 100, 100, 0])
  })

  it("hints plainer the more tries, on some tries only", () => {
    assert.strictEqual(hintAt(1), undefined)
    assert.strictEqual(hintAt(2), hints[0])
    assert.strictEqual(hintAt(4), hints[1])
    assert.strictEqual(hintAt(6), hints[2])
    assert.strictEqual(hintAt(9), hints[3])
    assert.strictEqual(inPlace(dealt), 0)
    assert.strictEqual(inPlace(inOrder), 5)
  })
})

describe("Cut", () => {
  it.effect("rolls a take on the reader's click, once, and moves on to the next page", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(CutNoDeps, { take: 1 })
      s.shared(Secreto, found)
      assert.deepStrictEqual(s.subscriptions, [shut])
      // A slate waiting for the click: the click rolls it, a second does nothing more.
      s.send(CutMessage.Slated({ slate: { take: 1, click: true, rolling: false, shut: false } }))
      s.send(CutMessage.ClickedSlate())
      assert.strictEqual(s.model.rolled, 1)
      assert.isTrue(s.model.slate?.rolling)
      s.send(CutMessage.ClickedSlate())
      assert.strictEqual(s.model.rolled, 1)
      // On to take 2: the block lifts for this one move, and shuts once the page is there.
      const next = Router.replace(SiteRoute, routeOf(2)).pipe(Command.map(() => CutMessage.Arrived()))
      s.send(CutMessage.MovedOn({ take: 2 })).expectExact(next)
      assert.strictEqual(s.model.take, 2)
      assert.isTrue(s.model.moving)
      assert.deepStrictEqual(s.subscriptions, [])
      s.resolve(next, "navigated")
      assert.isFalse(s.model.moving)
      assert.deepStrictEqual(s.subscriptions, [shut])
    }),
  )

  it.effect("says the exits are shut, every third try, once he's there to say it", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(CutNoDeps, { take: 1 })
      s.shared(Secreto, found)
      s.send(CutMessage.TriedToLeave({ back: false }))
      assert.strictEqual(s.model.line, null)
      s.send(CutMessage.Showed({ x: 300, y: 500 }))
      s.send(CutMessage.TriedToLeave({ back: false }))
      assert.strictEqual(s.model.line, null)
      s.send(CutMessage.TriedToLeave({ back: false }))
      assert.strictEqual(s.model.line, null)
      s.send(CutMessage.TriedToLeave({ back: false }))
      assert.strictEqual(s.model.line, "Still no.")
      s.send(CutMessage.TriedToLeave({ back: true }))
      assert.strictEqual(s.model.line, "There's no going back.\nOnly cutting.")
    }),
  )

  it.effect("splices the film at the table by tap, by key and by drag, and rings when it's in order", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(CutNoDeps, { take: 4 })
      s.shared(Secreto, found)
      s.send(CutMessage.ToTable()).send(CutMessage.MeasuredTrack({ width: 500 }))
      assert.deepStrictEqual(s.model.table?.order, dealt)
      assert.deepStrictEqual(s.subscriptions, [shut, 'nag:"0:0"'])
      // Two taps swap.
      s.send(CutMessage.TappedClip({ clip: "api" }))
        .expectExact(CueCut.make({ cues: ["pick"] }))
        .resolve(CueCut, Component.noop)
      assert.strictEqual(s.model.table?.picked, "api")
      s.send(CutMessage.TappedClip({ clip: "title" }))
        .expectExact(CueCut.make({ cues: ["tape"] }))
        .resolve(CueCut, Component.noop)
      assert.deepStrictEqual(s.model.table?.order, ["title", "credits", "home", "api", "docs"])
      assert.strictEqual(s.model.table?.hint, "2 of 5 in place")
      // An arrow moves the clip one place; on the second try Clac hints.
      s.send(CutMessage.PressedClip({ clip: "credits", key: "ArrowRight" })).resolve(CueCut, Component.noop)
      assert.deepStrictEqual(s.model.table?.order, ["title", "home", "credits", "api", "docs"])
      assert.strictEqual(s.model.line, hints[0])
      // Moving off the track does nothing, and makes no sound.
      s.send(CutMessage.PressedClip({ clip: "title", key: "ArrowLeft" }))
      assert.strictEqual(s.model.table?.tries, 2)
      // A drag: a short press is still a tap; past it, the clip lifts, and lands where it's dropped.
      s.send(CutMessage.GrabbedClip({ clip: "docs", x: 500 })).send(CutMessage.DraggedClip({ x: 505 }))
      assert.isFalse(s.model.table?.drag?.moved)
      s.send(CutMessage.DraggedClip({ x: 300 }))
        .expectExact(CueCut.make({ cues: ["lift"] }))
        .resolve(CueCut, Component.noop)
      s.send(CutMessage.DroppedClip()).resolve(CueCut, Component.noop)
      assert.deepStrictEqual(s.model.table?.order, ["title", "home", "docs", "credits", "api"])
      // A drag the browser takes away leaves the clips as they were.
      s.send(CutMessage.GrabbedClip({ clip: "api", x: 0 })).send(CutMessage.LostClip())
      assert.strictEqual(s.model.table?.drag, null)
      // The last move: in order, the tape and the bell, and the nag stops.
      s.send(CutMessage.PressedClip({ clip: "api", key: "ArrowLeft" }))
        .expectExact(CueCut.make({ cues: ["tape", "bell"] }))
        .resolve(CueCut, Component.noop)
      assert.isTrue(s.model.table?.solved)
      assert.deepStrictEqual(s.subscriptions, [shut])
      // Solved: the clips stay put.
      s.send(CutMessage.TappedClip({ clip: "title" }))
      assert.deepStrictEqual(s.model.table?.order, inOrder)
    }),
  )

  it.effect("nags after a quiet spell, plainer each time", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(CutNoDeps, { take: 4 })
      s.shared(Secreto, found)
      s.send(CutMessage.ToTable()).send(CutMessage.Nagged())
      assert.strictEqual(s.model.line, hints[0])
      assert.deepStrictEqual(s.subscriptions, [shut, 'nag:"0:2"'])
      // Each quiet spell, the next hint; past the last, the last again.
      s.send(CutMessage.Nagged())
      assert.strictEqual(s.model.line, hints[1])
      s.send(CutMessage.Nagged()).send(CutMessage.Nagged()).send(CutMessage.Nagged())
      assert.strictEqual(s.model.line, hints[3])
      assert.strictEqual(s.model.table?.tries, 10)
    }),
  )

  it.effect("splices the site back, then goes home with the exits open", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(CutNoDeps, { take: 4 })
      s.shared(Secreto, found)
      s.send(CutMessage.Spliced())
        .expectExact(Secreto.set(splice(found)))
        .resolve(Secreto.set(splice(found)), Component.noop)
      const home = Router.replace(SiteRoute, SiteRoute.Home()).pipe(Command.asNoop)
      s.send(CutMessage.Finished()).expectExact(home).resolve(home, "navigated")
      assert.isTrue(s.model.moving)
      assert.deepStrictEqual(s.subscriptions, [])
    }),
  )
})
