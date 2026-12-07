// corte cut --site, as Clac plays it: he cuts the real site apart, page by page (the home, a guide
// and an API page), turning it to 1930 ink as he goes, until he stands in the ruin; then the reader
// splices the pieces back in order on a cutting table, and the site comes back, signed.
//
// The script runs in the cut's workbench, a mount: it holds the page, reads where things are on it
// and cuts them (paper.ts), and says everything the view shows as a message: where Clac is and what
// he says, the ink, the slate, the table. What the reader does comes back to it through the mount's
// args: a slate rolled, the table solved.

import { type Cause, Effect, Fiber, Queue, Schema, Stream } from "effect"
import { Mount } from "effect/ui"
import {
  type Bench,
  bench,
  findText,
  heal,
  inkify,
  isElement,
  isHtml,
  isNode,
  letter,
  rand,
  ransom,
  visible,
  wrap,
} from "./paper.ts"
import { type Clip, CutMessage, type Pose, Take } from "./model.ts"
import { type Band, CutSound, type Loop } from "./sound.ts"
import styles from "./Cut.module.css"

/** The page each take plays on. */
export const pathOf: Record<Take, string> = { 1: "/", 2: "/docs/getting-started", 3: "/api/cut", 4: "/api/cut" }

/** What the workbench knows of the model: the take it opened on, the slates rolled, the table solved. */
const Args = Schema.Struct({ take: Take, rolled: Schema.Int, solved: Schema.Boolean })
type Args = typeof Args.Type

const sleep = (ms: number) => Effect.sleep(`${Math.round(ms)} millis`)
const all = <E extends Element>(selector: string, root: ParentNode = document) => [
  ...root.querySelectorAll<E>(selector),
]
const one = <E extends Element>(selector: string, root: ParentNode = document) => root.querySelector<E>(selector)

const header = () => one<HTMLElement>("#app header")
const main = () => one<HTMLElement>("#app main")
const footer = () => one<HTMLElement>("#app footer")
const title = () => all<HTMLElement>("#app main h1").find((h1) => h1.getBoundingClientRect().height > 2)
const article = () => one<HTMLElement>("#app main article")
const phone = () => window.innerWidth < 760

/** Scrolls at once: the site asks for smooth scrolling everywhere. */
const jump = (top: number) => Effect.sync(() => window.scrollTo({ top, behavior: "instant" }))

/** Scrolls so `element` is at `where` of the screen, and waits for the page to get there. */
const scrollTo = (element: Element | undefined, where = 0.4) =>
  Effect.gen(function* () {
    if (element === undefined || !element.isConnected) return
    const rect = element.getBoundingClientRect()
    const vh = window.innerHeight
    let top = window.scrollY + rect.top + rect.height / 2 - vh * where
    if (rect.height > vh * 0.55) top = window.scrollY + rect.top - 90
    top = Math.max(0, Math.min(top, document.documentElement.scrollHeight - vh))
    if (Math.abs(top - window.scrollY) < 4) return
    window.scrollTo({ top, behavior: "smooth" })
    let last = -1
    let still = 0
    for (let waited = 0; waited < 1300; waited += 50) {
      yield* sleep(50)
      if (Math.abs(window.scrollY - top) < 2) break
      if (window.scrollY === last) {
        if (++still > 3) break
      } else still = 0
      last = window.scrollY
    }
    yield* sleep(50)
  })

/** The pieces a page is made of: big containers opened up until each piece is about a screen. */
const blocksOf = (root: Element | null) => {
  const out: Array<HTMLElement> = []
  const walk = (element: Element, depth: number) => {
    const rect = element.getBoundingClientRect()
    if (rect.height < 8 || rect.width < 8 || rect.bottom < 0 || rect.top > window.innerHeight) return
    if (rect.height > window.innerHeight * 0.9 && element.children.length > 0 && depth < 5) {
      for (const child of element.children) walk(child, depth + 1)
    } else if (isHtml(element)) {
      out.push(element)
    }
  }
  if (root !== null) walk(root, 0)
  return out.filter(visible).slice(0, 26)
}

/** Clac and the cut's hands: everything a take does, said to the view as it happens. */
const director = (
  queue: Queue.Queue<CutMessage, Cause.Done>,
  sound: CutSound["Service"],
  hands: Bench,
  read: () => Args,
  still: boolean,
) => {
  const me = { x: 0, y: 0, pose: "idle" as Pose, shown: false, left: false, scale: 1 }
  let hops = 0
  let talking: Fiber.Fiber<void> | undefined
  let take: Take = read().take
  const send = (message: CutMessage) => Queue.offer(queue, message).pipe(Effect.asVoid)

  /** His size on the screen, as the view draws him. */
  const size = () => {
    const h = (phone() ? 118 : 178) * me.scale
    return { w: Math.round(h * 0.8), h }
  }
  const pose = (name: Pose) =>
    Effect.suspend(() => {
      me.pose = name
      return send(CutMessage.Posed({ pose: name }))
    })
  const face = (left: boolean) =>
    Effect.suspend(() => {
      me.left = left
      return send(CutMessage.Faced({ left }))
    })
  /** Faces him toward `element`. */
  const faceTo = (element: Element) => face(element.getBoundingClientRect().left < me.x)
  const show = (x: number, y: number) =>
    Effect.suspend(() => {
      Object.assign(me, { x, y, shown: true })
      return send(CutMessage.Showed({ x, y }))
    })
  const scale = (k: number) =>
    Effect.suspend(() => {
      me.scale = k
      return send(CutMessage.Scaled({ scale: k }))
    })

  const stopTalking = Effect.suspend(() => {
    const fiber = talking
    talking = undefined
    return fiber === undefined ? Effect.void : Fiber.interrupt(fiber)
  })
  const typing = (text: string, mood: Pose | undefined, hold: number | undefined) =>
    Effect.gen(function* () {
      yield* send(CutMessage.Said({ text: "" }))
      if (mood !== undefined) yield* pose(mood)
      for (let i = 0; i < text.length; i++) {
        const character = text[i] ?? ""
        yield* send(CutMessage.Said({ text: text.slice(0, i + 1) }))
        if (i % 2 === 0 && /\w/.test(character)) yield* sound.blip
        yield* sleep(/[.,?!]/.test(character) ? 100 : 22)
      }
      yield* sleep(hold ?? Math.max(800, text.length * 34))
    })
  /** Says `text`, typed, then holds it long enough to read. */
  const say = (text: string, { mood, hold }: { mood?: Pose; hold?: number } = {}) =>
    Effect.andThen(stopTalking, typing(text, mood, hold))
  /** Says `text` while he gets on with something else. */
  const blurt = (text: string, options: { mood?: Pose; hold?: number } = {}) =>
    Effect.gen(function* () {
      yield* stopTalking
      talking = yield* Effect.forkChild(typing(text, options.mood, options.hold))
    })
  const hush = Effect.andThen(stopTalking, send(CutMessage.Hushed()))
  const hide = Effect.suspend(() => {
    me.shown = false
    return Effect.andThen(hush, send(CutMessage.Hid()))
  })

  /** Leaps to (x, y), his feet's point on the screen, in an arc. */
  const hop = (
    x: number,
    y: number,
    { ms = 520, land = "idle", height = 110 }: { ms?: number; land?: Pose; height?: number } = {},
  ) =>
    Effect.gen(function* () {
      yield* face(x < me.x - 4 ? true : x > me.x + 4 ? false : me.left)
      yield* pose("jump")
      yield* sound.play("slide-up", { gain: 0.2, rate: 1.2 + Math.random() * 0.3 })
      Object.assign(me, { x, y })
      yield* send(CutMessage.Hopped({ hop: { id: ++hops, x, y, ms, height } }))
      yield* sleep(still ? 0 : ms)
      yield* pose(land)
      yield* sound.play("tock", { gain: 0.45, rate: 0.8 })
    })

  /** Where he stands to work on `element`: beside it if there's room, at the right edge if not. */
  const beside = (element: Element, above = false) => {
    const rect = element.getBoundingClientRect()
    const { w, h } = size()
    const vw = window.innerWidth - 24
    let x = rect.right + w * 0.5
    if (x + w / 2 > vw - 6) x = rect.left - w * 0.5
    if (x - w / 2 < 4) x = vw - w / 2 - 6
    let y = above ? rect.top + 6 : Math.min(rect.bottom + 6, window.innerHeight - 70)
    y = Math.max(y, h + 70)
    return [x, y] as const
  }
  const goTo = (element: Element | undefined, above = false) =>
    Effect.gen(function* () {
      if (element === undefined) return
      const [x, y] = beside(element, above)
      if (!me.shown) yield* show(x, y)
      else if (Math.hypot(x - me.x, y - me.y) > 8) yield* hop(x, y)
    })

  /** He claps his slate. */
  const clap = (hold = 220) =>
    Effect.gen(function* () {
      const before = me.pose
      yield* pose("clap")
      yield* sound.play("clap", { gain: 1 })
      yield* sleep(hold)
      yield* pose(before === "clap" || before === "jump" ? "idle" : before)
    })
  /** His other face, for a few frames, the room dimmed with it. */
  const dark = (frames = 3, dim = 0.32) =>
    Effect.gen(function* () {
      const before = me.pose
      yield* pose("dark")
      yield* sound.sting(0.12 + frames * 0.04)
      yield* send(CutMessage.Blacked({ black: dim, fade: false }))
      yield* sleep(frames * 42)
      yield* send(CutMessage.Blacked({ black: 0, fade: false }))
      yield* pose(before)
    })

  /** Cuts `element` out, Clac clapping as it comes free. */
  const snip = (element: HTMLElement | null | undefined, options: Parameters<Bench["cut"]>[1] = {}) =>
    hands.cut(element, { ms: 240, ...options, before: clap(100) })

  /** Hands the reader the scissors for `element`: "you" when they cut it, "late" if they don't in time. */
  const want = (element: HTMLElement | undefined, timeout: number, nagAt: number, nag: Effect.Effect<void>) => {
    if (element === undefined) return Effect.succeed("late" as const)
    const cut = Effect.callback<"you">((resume) => {
      const down = (event: PointerEvent) => {
        if (!isNode(event.target) || !element.contains(event.target)) return
        event.preventDefault()
        event.stopPropagation()
        resume(Effect.succeed("you"))
      }
      window.addEventListener("pointerdown", down, { capture: true })
      return Effect.sync(() => window.removeEventListener("pointerdown", down, { capture: true }))
    })
    return Effect.gen(function* () {
      element.setAttribute("data-cut-wanted", "")
      yield* Effect.forkChild(Effect.delay(nag, `${nagAt} millis`))
      return yield* Effect.race(cut, Effect.as(sleep(timeout), "late" as const))
    }).pipe(Effect.ensuring(Effect.sync(() => element.removeAttribute("data-cut-wanted"))))
  }

  /**
   * Waits for take `n`'s page to be drawn: its path, and a title that isn't `before`, since the
   * guide and the API page load their code first and show nothing meanwhile. A page that doesn't
   * come (its code never loaded) ends the cut there, the reader back home and the site as it was,
   * rather than cutting an empty page.
   */
  const arrive = (n: Take, before: HTMLElement | undefined) =>
    Effect.gen(function* () {
      for (let waited = 0; waited < 20_000; waited += 50) {
        const now = title()
        if (location.pathname === pathOf[n] && now !== undefined && now !== before) return
        yield* sleep(50)
      }
      yield* send(CutMessage.Finished())
      return yield* Effect.never
    })

  /** Moves the site to take `n`'s page, and waits for the page to be there. */
  const go = (n: Take) =>
    Effect.gen(function* () {
      take = n
      const before = title()
      yield* send(CutMessage.MovedOn({ take: n }))
      if (location.pathname !== pathOf[n]) {
        // A page drawn anew is whole: it shows once what was cut from it before is gone again.
        yield* Effect.acquireUseRelease(
          Effect.sync(() => document.documentElement.setAttribute("data-cut-away", "")),
          () => Effect.andThen(arrive(n, before), hands.reopen),
          () => Effect.sync(() => document.documentElement.removeAttribute("data-cut-away")),
        )
        yield* sleep(120)
      }
      for (const fallen of all("[data-cut-fall]")) fallen.removeAttribute("data-cut-fall")
      yield* jump(0)
      yield* sleep(60)
    })

  return {
    me,
    send,
    size,
    pose,
    face,
    faceTo,
    show,
    hide,
    scale,
    say,
    blurt,
    hush,
    hop,
    goTo,
    clap,
    dark,
    snip,
    want,
    arrive,
    go,
    take: () => take,
    read,
    ink: (ink: number) => send(CutMessage.Inked({ ink })),
    steady: (steady: boolean) => send(CutMessage.Steadied({ steady })),
    strip: (strip: boolean) => send(CutMessage.Stripped({ strip })),
    black: (black: number, fade = false) => send(CutMessage.Blacked({ black, fade })),
  }
}
type Director = ReturnType<typeof director>

/** The music under the cut: the projector's clatter, and later the band. */
interface Music {
  bed: Loop | undefined
  band: Band | undefined
}

/**
 * The slate before take `n`. On a page loaded fresh it waits for the reader's click, which lets the
 * sound out too; between takes it rolls by itself.
 */
const slate = (d: Director, sound: CutSound["Service"], n: Take, click: boolean) =>
  Effect.gen(function* () {
    const before = d.read().rolled
    yield* d.send(CutMessage.Slated({ slate: { take: n, click, rolling: !click, shut: false } }))
    if (click) {
      while (d.read().rolled === before) yield* sleep(50)
      yield* sound.ready(2500)
      yield* sleep(250)
    } else yield* sleep(650)
    yield* d.send(CutMessage.ShutSlate())
    yield* sleep(90)
    yield* sound.play("clap", { gain: 1 })
    yield* sound.tick(1)
    yield* d.send(CutMessage.Flashed({ flash: true }))
    yield* d.send(CutMessage.Slated({ slate: null }))
    yield* d.black(0)
    yield* sleep(160)
    yield* d.send(CutMessage.Flashed({ flash: false }))
  })

/** Cuts straight across the screen under the header, and lets the page fall away; then black. */
const crossCut = (d: Director, hands: Bench, sound: CutSound["Service"]) =>
  Effect.gen(function* () {
    const under = header()?.getBoundingClientRect().bottom ?? 0
    const y = Math.max(under + 2, 4)
    const line: Array<readonly [number, number]> = []
    for (let x = -10; x <= window.innerWidth + 24; x += 24) line.push([x, y + rand(-2.5, 2.5)])
    yield* d.pose("lunge")
    const { fade } = yield* hands.trace([line], 620, { blades: 44 })
    yield* d.clap(140)
    main()?.setAttribute("data-cut-fall", "")
    yield* sound.play("slide-down", { gain: 0.6, rate: 0.75 })
    yield* sound.flutter(0.9, 1.2)
    yield* d.hide
    yield* sleep(480)
    yield* fade
    yield* d.black(1, true)
    yield* sleep(230)
    yield* hands.clearHoles
  })

// ——— take 1: the home ———

const take1 = (d: Director, hands: Bench, sound: CutSound["Service"], music: Music) =>
  Effect.gen(function* () {
    music.bed = yield* sound.loop("clatter", { gain: 0.09 })
    yield* sleep(700)

    // The still of him on the stage goes dark for a frame, and he cuts himself out of it.
    const image = all<HTMLImageElement>("#app main picture img, #app main img")
      .filter(visible)
      .sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]
    if (image !== undefined && image.getBoundingClientRect().width > 200) {
      const rect = image.getBoundingClientRect()
      const [x0, y0, x1, y1] = rect.width / rect.height > 1 ? [0.53, 0.235, 0.825, 0.905] : [0.27, 0.555, 0.72, 0.94]
      const region = {
        left: rect.left + x0 * rect.width,
        top: rect.top + y0 * rect.height,
        width: (x1 - x0) * rect.width,
        height: (y1 - y0) * rect.height,
      }
      for (const dim of [0.3, 0, 0.45, 0]) {
        yield* d.black(dim)
        yield* sound.tick(1)
        yield* sleep(70)
      }
      yield* sound.sting(0.3)
      yield* sleep(500)
      const scrap = yield* hands.cutPicture(image, region, { ms: 1000, page: "home", before: sound.play("clap") })
      // The picture falls away, and he is standing in the hole it left, as big as it was.
      yield* d.scale((region.height * 0.9) / d.size().h)
      yield* d.pose("dark")
      yield* d.show(region.left + region.width / 2, region.top + region.height - 4)
      yield* hands.drop(scrap)
      yield* sound.sting(0.25)
      yield* sleep(160)
      yield* d.pose("scheme")
      yield* sleep(500)
    } else {
      yield* d.show(window.innerWidth * 0.72, window.innerHeight * 0.75)
      yield* d.pose("scheme")
      yield* sound.play("two-bits", { gain: 0.35 })
    }
    yield* d.face(true)
    yield* d.say("You typed it.", { mood: "sweet2", hold: 600 })
    yield* d.say("corte cut --site.\nThe whole site.", { mood: "scheme", hold: 700 })
    yield* d.dark(2)
    yield* d.say("Hold still.", { mood: "idle", hold: 300 })
    yield* d.hush
    yield* d.scale(1)

    // The talkie button: not yet.
    const talkie = all<HTMLButtonElement>("#app main button").find(
      (button) => visible(button) && /talkie|sound/i.test(button.textContent ?? ""),
    )
    if (talkie !== undefined) {
      yield* d.goTo(talkie)
      yield* d.faceTo(talkie)
      yield* d.blurt("A talkie? Not yet.", { mood: "bend", hold: 400 })
      yield* d.snip(talkie, { collapse: "hide", page: "home" })
      yield* sleep(300)
    }

    // The links up top.
    const links = all<HTMLElement>("#app header nav a").filter(visible)
    const bar = links[0]?.parentElement
    if (bar !== undefined && bar !== null) {
      const rect = bar.getBoundingClientRect()
      const { h } = d.size()
      yield* d.hop(Math.min(window.innerWidth - 60, rect.left + rect.width * 0.5), rect.bottom + h + 24)
      yield* d.face(true)
      yield* d.blurt("You won't need a map.", { mood: "scheme", hold: 300 })
      for (const link of links) yield* d.snip(link, { collapse: "inline", ms: 200, page: "header" })
    }

    // The headline, re-spliced: "Give your agent a film studio." becomes "Give me your film studio."
    const headline = title()
    if (headline !== undefined) {
      yield* d.send(CutMessage.Named({ page: "home", text: headline.textContent ?? "" }))
      const lead = headline.parentElement?.querySelector("p") ?? one("#app main p")
      yield* d.goTo(headline)
      yield* d.faceTo(headline)
      yield* d.say("This headline's wrong.", { mood: "scheme", hold: 300 })
      const give = wrap(findText(headline, "Give"))
      const agent = wrap(findText(headline, "agent"))
      const a = wrap(findText(headline, "a"))
      if (give !== undefined && agent !== undefined) {
        for (const word of [agent, a]) if (word !== undefined) yield* d.snip(word, { collapse: "inline", page: "home" })
        const m = ransom("m", -5)
        const e = ransom("e", 6, true)
        give.after(" ", m, e)
        yield* sleep(120)
        yield* hands.fly(letter(lead, "music", 0), m, { spin: 1 })
        yield* hands.fly(letter(lead, "every", 0), e, { ms: 560 })
      }
      yield* Effect.forkChild(d.clap())
      yield* d.ink(0.22)
      yield* inkify(sound, [headline])
      yield* d.say("There. Now it's honest.", { mood: "sweet2", hold: 700 })
      yield* d.hush
    }

    // The ticket: the reader's turn with the scissors.
    const ticket = all<HTMLElement>("#app main a").find(
      (link) => visible(link) && link.getBoundingClientRect().height > 30,
    )
    if (ticket !== undefined) {
      yield* d.goTo(ticket)
      yield* d.faceTo(ticket)
      yield* d.pose("show")
      yield* d.steady(true)
      yield* d.blurt("Your turn.\nTear the ticket.", { mood: "show", hold: 200 })
      const how = yield* d.want(
        ticket,
        7000,
        3600,
        d.blurt("Click it. It's only a ticket.", { mood: "bend", hold: 200 }),
      )
      yield* d.steady(false)
      if (how === "you") {
        yield* sound.play("chuckle-1", { gain: 0.5 })
        yield* hands.cut(ticket, {
          ms: 260,
          collapse: "hide",
          page: "home",
          before: sound.play("clap", { gain: 0.8, rate: 1.1 }),
        })
        yield* d.say("Ooh. A natural.", { mood: "sweet2", hold: 500 })
      } else {
        yield* d.say("Too slow. Mine.", { mood: "scheme", hold: 200 })
        yield* d.snip(ticket, { collapse: "hide", page: "home" })
      }
    }

    // The rest of the hero, and the scrollbar becomes film.
    const rest = [headline?.parentElement?.querySelector("p"), all("#app main code").find(visible)].filter(visible)
    for (const piece of rest) yield* d.snip(piece, { across: true, collapse: "hide", ms: 300, page: "home" })
    const { w } = d.size()
    yield* d.hop(window.innerWidth - w / 2 - 34, window.innerHeight * 0.62)
    yield* d.face(false)
    yield* d.strip(true)
    yield* sound.play("roll", { gain: 0.7 })
    yield* d.ink(0.38)
    yield* Effect.forkChild(inkify(sound, [header()]))
    yield* d.say("Also, I fixed your scrollbar.", { mood: "show", hold: 600 })
    yield* d.say("Next door.", { mood: "scheme", hold: 300 })
    yield* d.hush
    yield* crossCut(d, hands, sound)
  })

// ——— take 2: a guide ———

const take2 = (d: Director, hands: Bench, sound: CutSound["Service"]) =>
  Effect.gen(function* () {
    yield* d.ink(0.4)
    const headline = title()
    const text = article()
    if (headline !== undefined) yield* d.send(CutMessage.Named({ page: "docs", text: headline.textContent ?? "" }))
    yield* Effect.forkChild(inkify(sound, all("#app main > * nav")))

    // "Getting started" becomes "Getting cut".
    if (headline !== undefined) {
      yield* d.goTo(headline)
      yield* d.face(true)
      yield* d.say("Getting started?", { mood: "bend", hold: 250 })
      const word = wrap(findText(headline, "started"))
      if (word !== undefined) {
        yield* d.snip(word, { collapse: "inline", page: "docs" })
        yield* sleep(250)
        const c = ransom("c", -4)
        const u = ransom("u", 5, true)
        const t = ransom("t", -7)
        word.after(c, u, t)
        yield* hands.fly(letter(text, "corte", 0), c, { ms: 520 })
        yield* hands.fly(letter(text, "turns", 1), u, { ms: 480, spin: 1 })
        yield* hands.fly(letter(text, "the", 0), t, { ms: 480 })
      }
      yield* Effect.forkChild(d.clap())
      yield* inkify(sound, [headline])
      yield* d.say("Getting cut.", { mood: "sweet2", hold: 500 })
    }

    // A word the reader must cut.
    const lie = wrap(findText(text, "pure")) ?? wrap(findText(text, "exact")) ?? wrap(findText(text, "function"))
    if (lie !== undefined) {
      yield* scrollTo(lie, 0.5)
      yield* d.goTo(lie)
      yield* d.faceTo(lie)
      yield* d.steady(true)
      yield* d.blurt("One word here is lying.\nYou cut it.", { mood: "scheme", hold: 200 })
      const how = yield* d.want(
        lie,
        13_000,
        5500,
        d.blurt(`“${lie.textContent}”.\nNothing here is ${lie.textContent}.`, { mood: "bend", hold: 200 }),
      )
      yield* d.steady(false)
      if (how === "you") {
        yield* hands.cut(lie, {
          ms: 220,
          collapse: "inline",
          page: "docs",
          before: sound.play("clap", { gain: 0.8, rate: 1.1 }),
        })
        yield* d.say("See? You're good at this.", { mood: "sweet2", hold: 400 })
        yield* d.dark(2)
        yield* d.say("Too good.", { mood: "sweet2", hold: 400 })
      } else {
        yield* d.say("I'll do it.\nI always do it.", { mood: "idle", hold: 200 })
        yield* d.snip(lie, { collapse: "inline", page: "docs" })
      }
      yield* d.hush
    }

    // Down the guide, faster and faster.
    const heads = text === undefined || text === null ? [] : all<HTMLElement>("h2", text).slice(0, 3)
    const quips = ["Install. Gone.", "A first film? Not yours.", "Faster."]
    for (const [i, head] of heads.entries()) {
      yield* scrollTo(head, 0.3)
      yield* d.goTo(head)
      yield* d.face(true)
      yield* d.blurt(quips[i] ?? "", { mood: i === 2 ? "lunge" : "scheme", hold: 200 })
      const next = head.nextElementSibling
      const code = all<HTMLElement>("pre", head.parentElement ?? document).find(
        (pre) => pre.getBoundingClientRect().top > head.getBoundingClientRect().top,
      )
      yield* d.snip(head, { across: true, collapse: "block", ms: 260, page: "docs" })
      if (next !== code && visible(next)) {
        yield* d.snip(next, { across: true, collapse: "block", ms: 220, page: "docs" })
      }
      if (code !== undefined && visible(code)) {
        yield* d.snip(code, { across: true, collapse: "block", ms: 260, page: "docs" })
      }
      yield* d.ink(0.45 + i * 0.07)
    }
    yield* d.hush

    // The guides themselves.
    window.scrollTo({ top: 0, behavior: "smooth" })
    yield* sleep(500)
    const guides = all<HTMLElement>("#app main nav").find(visible)
    if (guides !== undefined) {
      yield* d.goTo(guides)
      yield* d.face(true)
      yield* d.blurt("No guides.\nI'm the guide.", { mood: "sign", hold: 300 })
      yield* d.snip(guides, { collapse: "hide", ms: 520, page: "docs" })
      yield* sleep(400)
    }
    yield* d.say("Now the reference.\nWhere they keep my name.", { mood: "scheme", hold: 400 })
    yield* d.hush
    yield* crossCut(d, hands, sound)
  })

// ——— take 3: an API page, and the ruin ———

const take3 = (d: Director, hands: Bench, sound: CutSound["Service"], music: Music) =>
  Effect.gen(function* () {
    yield* d.ink(0.66)
    music.band ??= yield* sound.band({ gain: 0.32, dark: 1 })
    if (music.bed !== undefined) yield* music.bed.level(0.05)
    const headline = title()
    if (headline !== undefined) yield* d.send(CutMessage.Named({ page: "api", text: headline.textContent ?? "" }))
    yield* Effect.forkChild(inkify(sound, all("#app main > * > *")))

    if (headline !== undefined) {
      yield* d.goTo(headline)
      yield* d.face(true)
      yield* d.say(`${(headline.textContent ?? "").trim()}.\nThey named a page after me.`, { mood: "sign", hold: 600 })
    }

    // The exports in the margin, one snip each.
    const navs = all<HTMLElement>("#app main nav").filter(visible)
    const margin = navs.length > 1 ? navs.at(-1) : undefined
    const names = (
      margin === undefined
        ? all<HTMLElement>("#app main article h3, #app main article dt")
        : all<HTMLElement>("a", margin)
    )
      .filter(visible)
      .slice(0, phone() ? 4 : 7)
    const first = names[0]
    if (first !== undefined) {
      yield* d.goTo(first)
      yield* d.faceTo(first)
      // An entry's name, without the one-letter mark of its kind in front.
      const named = (entry: HTMLElement) => {
        const mark = (entry.firstElementChild?.textContent ?? "").trim()
        const text = (entry.textContent ?? "").trim()
        return entry.firstElementChild !== null && mark.length <= 2 ? text.slice(mark.length).trim() : text
      }
      yield* d.blurt(`${names.map(named).slice(0, 3).join(". ")}.\nMine. All mine.`, { mood: "scheme", hold: 200 })
      for (const name of names) {
        yield* hands.cut(name, { ms: 150, collapse: "hole", page: "api", before: sound.snip(1.2, 1) })
      }
    }

    // Everything.
    yield* d.hush
    const { h } = d.size()
    yield* d.hop(window.innerWidth / 2, window.innerHeight * 0.55 + h / 2, { ms: 600, height: 160 })
    yield* d.face(false)
    yield* sound.dread(3.4, 0.13)
    if (music.band !== undefined) yield* music.band.dark(1, 0.3)
    yield* d.dark(4, 0.6)
    yield* d.say("Now everything.", { mood: "dark", hold: 300 })
    yield* d.hush
    yield* d.ink(0.85)
    const top = header()
    const pieces = [top, ...blocksOf(main()), footer()].filter(visible)
    yield* d.pose("lunge")
    yield* Effect.forEach(
      pieces,
      (piece, i) =>
        Effect.gen(function* () {
          yield* sleep(i * 120)
          yield* hands.cut(piece, {
            across: true,
            collapse: "hide",
            ms: 340,
            clip: true,
            page: piece === top ? "header" : "api",
          })
          if (i % 3 === 0) yield* Effect.forkChild(d.clap(90))
        }),
      { concurrency: "unbounded", discard: true },
    )

    // The ruin.
    yield* sleep(500)
    yield* d.send(CutMessage.Ruined({ ruin: true }))
    yield* sound.play("crash", { gain: 0.5 })
    yield* d.ink(1)
    yield* d.hop(window.innerWidth / 2, window.innerHeight * 0.62, { ms: 700, height: 120 })
    if (music.band !== undefined) yield* music.band.dark(0.6, 1)
    yield* sound.play("swell", { gain: 0.4 })
    yield* d.say("There.", { mood: "sweet2", hold: 500 })
    yield* d.say("Isn't it beautiful?", { mood: "sweet2", hold: 1100 })
    yield* d.hush
    yield* sleep(500)
    yield* d.dark(3, 0.5)
    yield* sleep(500)
  })

// ——— take 4: the cutting table ———

/** Brings `clip`'s part of the site back while the playhead crosses it. */
const restore = (d: Director, hands: Bench, sound: CutSound["Service"], music: Music, clip: Clip) =>
  Effect.gen(function* () {
    switch (clip) {
      case "title": {
        if (music.band !== undefined) {
          yield* music.band.dark(0, 0.8)
          yield* music.band.level(0.5)
        }
        if (music.bed !== undefined) yield* music.bed.stop(0.8)
        yield* sound.play("sparkle", { gain: 0.5 })
        yield* d.go(1)
        yield* d.send(CutMessage.Ruined({ ruin: false }))
        yield* hands.mend("header", 600)
        // What has no piece to land (a reload at the table cut nothing on this visit) is back with it.
        yield* heal(false, header())
        return yield* d.ink(0.8)
      }
      case "home": {
        yield* d.go(1)
        yield* hands.mend("home")
        yield* heal(false)
        return yield* d.ink(0.6)
      }
      case "docs": {
        yield* d.go(2)
        yield* hands.mend("docs")
        yield* heal(false)
        return yield* d.ink(0.4)
      }
      case "api": {
        yield* d.go(4)
        yield* hands.mend("api")
        yield* heal(false)
        return yield* d.ink(0.2)
      }
      case "credits": {
        yield* hands.clearHoles
        yield* d.send(CutMessage.Spliced())
        // The credits: the foot of the page (which grows as it's read, so until it holds still).
        for (let i = 0, last = -1; i < 12; i++) {
          const bottom = document.documentElement.scrollHeight - window.innerHeight
          if (bottom === last) break
          last = bottom
          yield* jump(bottom)
          yield* sleep(90)
        }
        yield* hands.mend(undefined)
        yield* heal(true)
        yield* d.ink(0)
        return yield* d.strip(false)
      }
    }
  })

const take4 = (d: Director, hands: Bench, sound: CutSound["Service"], music: Music) =>
  Effect.gen(function* () {
    yield* d.send(CutMessage.Ruined({ ruin: true }))
    music.band ??= yield* sound.band({ gain: 0.32, dark: 0.6 })
    yield* d.ink(1)
    yield* d.strip(true)
    yield* d.send(CutMessage.ToTable())
    yield* sleep(650)
    const table = one("[data-cut-table]")?.getBoundingClientRect()
    const x = phone() || table === undefined ? 56 : Math.max(90, table.left + 110)
    const y = (table?.top ?? window.innerHeight * 0.6) + 6
    if (d.me.shown) yield* d.hop(x, y, { ms: 600, height: 140 })
    else yield* d.show(x, y)
    yield* d.face(false)
    yield* d.say("Put it back.\nAs a film. Everything's a film now.", { mood: "show", hold: 700 })
    while (!d.read().solved) yield* sleep(80)
    yield* sleep(900)
    yield* d.say("Title. Three takes. Credits.\nThat's a film.", { mood: "sweet2", hold: 900 })
    yield* d.say("Roll it.", { mood: "show", hold: 500 })
    yield* d.hush
    // The playhead crosses each clip; under it, that part of the site comes back.
    for (const clip of ["title", "home", "docs", "api", "credits"] as const) {
      yield* d.send(CutMessage.Rolled({ clip }))
      yield* sound.tick(1)
      yield* Effect.all([sleep(1500), restore(d, hands, sound, music, clip)], {
        concurrency: "unbounded",
        discard: true,
      })
    }
    yield* d.send(CutMessage.Rolled({ clip: null }))
    yield* d.send(CutMessage.OffTable())
    yield* sleep(500)
  })

/** A bow, the beret, and the end. */
const finish = (d: Director, sound: CutSound["Service"], music: Music) =>
  Effect.gen(function* () {
    const { h } = d.size()
    yield* d.hop(window.innerWidth / 2, Math.min(window.innerHeight - 40, window.innerHeight * 0.5 + h / 2), {
      ms: 600,
      height: 140,
    })
    yield* d.face(false)
    yield* d.send(CutMessage.Crowned())
    yield* sound.play("swell", { gain: 0.5 })
    yield* d.say("That's a wrap.\nProjectionist: you.", { mood: "show", hold: 1400 })
    yield* d.hush
    yield* d.send(CutMessage.Ended())
    yield* sound.play("bell", { gain: 0.5 })
    yield* sleep(1900)
    yield* d.send(CutMessage.Irised())
    if (music.band !== undefined) yield* music.band.stop(1.2)
    yield* sleep(1150)
    yield* d.send(CutMessage.Finished())
  })

/** A take loaded fresh: what the takes before it left behind. */
const aftermath = (d: Director, sound: CutSound["Service"], n: Take) =>
  Effect.gen(function* () {
    if (n < 2) return
    for (const link of all("#app header nav a")) link.setAttribute("data-cut", "gone")
    yield* d.ink(n === 2 ? 0.38 : 0.66)
    yield* d.strip(true)
    yield* Effect.forkChild(inkify(sound, [header()]))
  })

/** The whole cut, from take `from`. */
const show = (d: Director, hands: Bench, sound: CutSound["Service"], from: Take) =>
  Effect.gen(function* () {
    const music: Music = { bed: undefined, band: undefined }
    yield* jump(0)
    // Loaded fresh, the page may still be on its way.
    if (location.pathname === pathOf[from]) yield* d.arrive(from, undefined)
    else yield* d.go(from)
    yield* aftermath(d, sound, from)
    // A fresh page: the reader rolls it.
    yield* slate(d, sound, from, true)
    if (from > 1) music.bed = yield* sound.loop("clatter", { gain: 0.07 })
    if (from <= 1) yield* take1(d, hands, sound, music)
    if (from <= 2) {
      if (from < 2) {
        yield* d.go(2)
        yield* slate(d, sound, 2, false)
      }
      yield* take2(d, hands, sound)
    }
    if (from <= 3) {
      if (from < 3) {
        yield* d.go(3)
        yield* slate(d, sound, 3, false)
      }
      yield* take3(d, hands, sound, music)
      // The table, on the ruin's page: the door says take 4, so a reload comes back to the table.
      yield* d.send(CutMessage.MovedOn({ take: 4 }))
    }
    yield* take4(d, hands, sound, music)
    yield* finish(d, sound, music)
  })

/** While the cut runs, the page holds still: Clac scrolls it, and the keys that would are his. */
const holdPage = Effect.acquireRelease(
  Effect.sync(() => {
    const hold = (event: Event) => event.preventDefault()
    // Not on the cut's own buttons: Space presses them there, and scrolls nothing.
    const keys = (event: KeyboardEvent) => {
      if (isElement(event.target) && event.target.closest(`.${styles.cut} button`) !== null) return
      if ([" ", "ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"].includes(event.key)) event.preventDefault()
    }
    // Buttons outside the cut do nothing while it runs: links the Router holds shut.
    const press = (event: MouseEvent) => {
      if (!isElement(event.target)) return
      const button = event.target.closest("#app button")
      if (button !== null && button.closest(`.${styles.cut}`) === null) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener("wheel", hold, { passive: false })
    window.addEventListener("touchmove", hold, { passive: false })
    window.addEventListener("keydown", keys)
    window.addEventListener("click", press, { capture: true })
    return () => {
      window.removeEventListener("wheel", hold)
      window.removeEventListener("touchmove", hold)
      window.removeEventListener("keydown", keys)
      window.removeEventListener("click", press, { capture: true })
    }
  }),
  (release) => Effect.sync(release),
)

/** The cut's layers that paper.ts fills: the holes, the floor and the scissors' lines. */
const layersIn = (node: HTMLElement) => {
  const holes = document.createElement("div")
  holes.className = styles.holes
  const floor = document.createElement("div")
  floor.className = styles.floor
  const fx = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  fx.setAttribute("class", styles.fx)
  node.append(holes, floor, fx)
  return { holes, floor, fx }
}

/**
 * The cut's workbench: opens its sound, holds the page, lays out the bench and runs the takes from
 * the one it opened on, telling the view what happens. Ending it (the cut unmounting) stops whatever
 * was under way and takes every mark off the site.
 */
export const Workbench = Mount.makeStream("CutWorkbench", { args: Args.fields }, (node: HTMLElement, args, changes) =>
  Stream.callback<CutMessage, never, CutSound>((queue) =>
    Effect.gen(function* () {
      const sound = yield* CutSound
      yield* sound.open
      yield* holdPage
      let latest = args
      yield* Stream.runForEach(changes, (next) => Effect.sync(() => (latest = next))).pipe(Effect.forkScoped)
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      const layers = layersIn(node)
      yield* Effect.addFinalizer(() =>
        Effect.andThen(
          heal(true),
          Effect.sync(() => {
            node.replaceChildren()
            for (const ransomed of all(`.${styles.ransom}`)) ransomed.remove()
          }),
        ),
      )
      const hands = bench(layers, sound, still)
      const d = director(queue, sound, hands, () => latest, still)
      yield* show(d, hands, sound, args.take)
    }),
  ),
)
