// corte cut --site: the secret path's last layer. Clac cuts the real site apart, page by page, the
// home, a guide and an API page, turning it to 1930 ink as he goes, until he stands in the ruin;
// then the reader splices the pieces back in order on a cutting table, and the site comes back,
// signed. site.js calls `run()` when the URL carries `?corte=cut`.
//
// Takes (and the dev skip, `?corte=cut&take=N`): 1 the home, 2 a guide (/docs/getting-started),
// 3 an API page (/api/cut) and the ruin, 4 the cutting table. A take loaded fresh opens on a slate
// that waits for a click (sound needs a gesture); between takes the page is never reloaded (the
// site's own router moves it), so the music goes on and the floor keeps its pile.

import * as A from "./finale-audio.js"
import * as C from "./finale-actor.js"
import * as K from "./finale-cut.js"
import * as Ink from "./finale-ink.js"
import * as Table from "./finale-table.js"
import { blackout, holes, phone, rand, sleep, stage, styled } from "./finale-stage.js"
import { raise } from "./state.js"

const PAGES = { 1: "/", 2: "/docs/getting-started", 3: "/api/cut", 4: "/api/cut" }
const SCENES = { 1: "home", 2: "docs", 3: "api", 4: "table" }

const $ = (s, root = document) => root.querySelector(s)
const $$ = (s, root = document) => [...root.querySelectorAll(s)]
const html = document.documentElement

let take = 1
let started = false
let navigating = false
let held = false
let band
let bed

// ---------- the page, held ----------

const visible = (el) => {
  if (!el || !el.isConnected || el.getAttribute("data-finale-cut")) return false
  const r = el.getBoundingClientRect()
  return (
    r.width > 2 &&
    r.height > 2 &&
    r.bottom > 0 &&
    r.top < window.innerHeight &&
    getComputedStyle(el).visibility !== "hidden"
  )
}
const header = () => $("#app header")
const main = () => $("#app main")
const footer = () => $("#app footer")
const title = () => $$("#app main h1").find((h) => h.getBoundingClientRect().height > 2)
const article = () => $("#app main article")

// While he cuts, he holds the page still, and keeps the exits shut.
const hold = (e) => {
  if (held) e.preventDefault()
}
const holdKeys = (e) => {
  if (held && [" ", "ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"].includes(e.key)) e.preventDefault()
}
let complained = 0
const exits = (e) => {
  const a = e.target.closest?.("a, button")
  if (!a || !started || a.closest("#finale")) return
  e.preventDefault()
  e.stopPropagation()
  if (a.hasAttribute("data-finale-cut") || a.hasAttribute("data-finale-wanted")) return
  if (complained++ % 3 === 0 && C.state.visible) {
    void C.say(complained < 3 ? "No leaving.\nI cut the exits." : "Still no.", { mood: "scheme", hold: 700 })
  }
}
const back = () => {
  if (navigating || !started) return
  // The back button: put the page he's on back, and say so.
  navigating = true
  history.pushState({}, "", urlFor(take))
  dispatchEvent(new PopStateEvent("popstate", { state: {} }))
  navigating = false
  if (C.state.visible) void C.say("There's no going back.\nOnly cutting.", { mood: "dark", hold: 900 })
}

const urlFor = (n) => `${PAGES[n]}?corte=cut&take=${n}`

/** Moves the site to `path` with its own router (no reload), and waits for the page to be there. */
const go = async (n) => {
  take = n
  const path = PAGES[n]
  const before = title()
  if (location.pathname !== path) {
    navigating = true
    history.pushState({}, "", urlFor(n))
    dispatchEvent(new PopStateEvent("popstate", { state: {} }))
    navigating = false
    const t0 = performance.now()
    while (performance.now() - t0 < 4000) {
      await sleep(50)
      const h = title()
      if (location.pathname === path && h && h !== before) break
    }
    await sleep(120)
  } else history.replaceState(history.state, "", urlFor(n))
  for (const el of $$("[data-finale-fall]")) el.removeAttribute("data-finale-fall")
  jump(0)
  await sleep(60)
}

/** Scrolls at once (the site asks for smooth scrolling everywhere). */
const jump = (top) => window.scrollTo({ top, behavior: "instant" })

const scrollToEl = async (el, where = 0.4) => {
  if (!el || !el.isConnected) return
  const r = el.getBoundingClientRect()
  const vh = window.innerHeight
  let top = window.scrollY + r.top + r.height / 2 - vh * where
  if (r.height > vh * 0.55) top = window.scrollY + r.top - 90
  top = Math.max(0, Math.min(top, document.documentElement.scrollHeight - vh))
  if (Math.abs(top - window.scrollY) < 4) return
  window.scrollTo({ top, behavior: "smooth" })
  const start = performance.now()
  let last = -1
  let still = 0
  while (performance.now() - start < 1300) {
    await sleep(50)
    if (Math.abs(window.scrollY - top) < 2) break
    if (window.scrollY === last) {
      if (++still > 3) break
    } else still = 0
    last = window.scrollY
  }
  await sleep(50)
}

/** Where Clac stands to work on `el`: beside it if there's room, at the right edge if not. */
const beside = (el, { above = false } = {}) => {
  const r = el.getBoundingClientRect()
  const { w, h } = C.size()
  const vw = window.innerWidth - 24
  const vh = window.innerHeight
  let x = r.right + w * 0.5
  if (x + w / 2 > vw - 6) x = r.left - w * 0.5
  if (x - w / 2 < 4) x = vw - w / 2 - 6
  let y = above ? r.top + 6 : Math.min(r.bottom + 6, vh - 70)
  y = Math.max(y, h + 70)
  return [x, y]
}
const goTo = async (el, opts) => {
  if (!el) return
  const [x, y] = beside(el, opts)
  if (!C.state.visible) C.show(x, y)
  else if (Math.hypot(x - C.state.x, y - C.state.y) > 8) await C.hop(x, y)
}

const snip = (el, opts = {}) => K.cut(el, { ms: 240, ...opts, beforeRelease: () => C.clap(100) })
const snipAll = async (els, opts) => {
  for (const el of els) await snip(el, opts)
}

/** Hands the reader the scissors for `el`: resolves "you" when they cut it, "late" if they don't. */
const want = (el, timeout, { nagAt, nag } = {}) =>
  new Promise((resolve) => {
    if (!el) {
      resolve("late")
      return
    }
    el.setAttribute("data-finale-wanted", "")
    const t0 = performance.now()
    let nagged = false
    const onDown = (e) => {
      if (!el.contains(e.target)) return
      e.preventDefault()
      e.stopPropagation()
      done("you")
    }
    const iv = setInterval(() => {
      const dt = performance.now() - t0
      if (nag && !nagged && dt > nagAt) {
        nagged = true
        nag()
      }
      if (dt > timeout) done("late")
    }, 100)
    const done = (how) => {
      clearInterval(iv)
      removeEventListener("pointerdown", onDown, true)
      el.removeAttribute("data-finale-wanted")
      resolve(how)
    }
    addEventListener("pointerdown", onDown, true)
  })

// What each page was called, for the clips on the table.
const TEXTS = "finale-texts"
const texts = () => {
  let kept = {}
  try {
    kept = JSON.parse(sessionStorage.getItem(TEXTS) ?? "{}")
  } catch {
    // Nothing kept, or unreadable: start from the page as it is.
  }
  return {
    title: "corte",
    home: "Give your agent a film studio.",
    docs: "Getting started",
    api: "Cut",
    credits: "The End",
    ...kept,
  }
}
const remember = (key, text) => {
  if (!text) return
  const kept = texts()
  kept[key] = text.trim().replaceAll(/\s+/g, " ").slice(0, 60)
  sessionStorage.setItem(TEXTS, JSON.stringify(kept))
}

// ---------- the slate ----------

let rolled = 0
const slate = async (n, { click }) => {
  // The take the reader just rolled by hand needs no second slate.
  if (!click && rolled === n) {
    rolled = 0
    return
  }
  rolled = click ? n : 0
  const room = document.createElement("div")
  room.className = `finale-slate-room${click ? "" : " quick"}`
  room.innerHTML = `<div class="finale-slate">
      <div class="finale-stick"></div>
      <div class="finale-slate-body">
        <div class="finale-slate-row">
          <div><small>PROD.</small><b>corte</b></div>
          <div><small>SCENE</small><b>${SCENES[n]}</b></div>
          <div><small>TAKE</small><b>${n}</b></div>
        </div>
        <div class="finale-slate-cmd"><i>$</i> corte cut --site</div>
        <div class="finale-slate-go">${click ? "click to roll" : "rolling"}</div>
      </div>
    </div>`
  stage.append(room)
  if (click) {
    await new Promise((resolve) => {
      const go = (e) => {
        if (e.type === "keydown" && !["Enter", " "].includes(e.key)) return
        e.preventDefault()
        void A.unlock()
        room.removeEventListener("pointerdown", go)
        removeEventListener("keydown", go)
        resolve()
      }
      room.addEventListener("pointerdown", go)
      addEventListener("keydown", go)
    })
    room.querySelector(".finale-slate-go").textContent = "rolling"
    await Promise.race([A.unlock(), sleep(2500)])
    await Promise.race([C.ready(), sleep(2500)])
    await sleep(250)
  } else await sleep(650)
  room.querySelector(".finale-stick").classList.add("shut")
  await sleep(90)
  A.play("clap", { gain: 1 })
  A.tick(1)
  const flash = document.createElement("div")
  flash.className = "finale-flash"
  stage.append(flash)
  room.remove()
  blackout.style.transition = "none"
  blackout.style.opacity = "0"
  await sleep(60)
  void flash
    .animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: "forwards" })
    .finished.then(() => flash.remove())
}

/** Cuts straight across the screen under the header, and lets the page fall away; then black. */
const crossCut = async () => {
  const hb = header()?.getBoundingClientRect().bottom ?? 0
  const y = Math.max(hb + 2, 4)
  const pts = []
  for (let x = -10; x <= window.innerWidth + 24; x += 24) pts.push([x, y + rand(-2.5, 2.5)])
  C.pose("lunge")
  const fade = await K.trace([pts], 620, { blades: 44 })
  await C.clap(140)
  main()?.setAttribute("data-finale-fall", "")
  A.play("slide-down", { gain: 0.6, rate: 0.75 })
  A.flutter(0.9, 1.2)
  C.hide()
  await sleep(480)
  fade()
  blackout.style.transition = "opacity .2s"
  blackout.style.opacity = "1"
  await sleep(230)
  K.clearHoles()
}

// ---------- take 1: the home ----------

const take1 = async () => {
  await go(1)
  bed = A.loop("clatter", { gain: 0.09 })
  await sleep(700)
  remember("home", title()?.textContent)

  // The poster of him on the stage goes dark for a frame, and he cuts himself out of it.
  const img = $$("#app main picture img, #app main img")
    .filter(visible)
    .sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]
  if (img && img.getBoundingClientRect().width > 200) {
    const r = img.getBoundingClientRect()
    const f = r.width / r.height > 1 ? [0.53, 0.235, 0.825, 0.905] : [0.27, 0.555, 0.72, 0.94]
    const region = {
      left: r.left + f[0] * r.width,
      top: r.top + f[1] * r.height,
      width: (f[2] - f[0]) * r.width,
      height: (f[3] - f[1]) * r.height,
    }
    for (const dim of [0.3, 0, 0.45, 0]) {
      blackout.style.transition = "none"
      blackout.style.opacity = String(dim)
      A.tick(1)
      await sleep(70)
    }
    A.sting(0.3)
    await sleep(500)
    const { scrap } = await K.cutPicture(img, region, { ms: 1000, page: "home", beforeRelease: () => A.play("clap") })
    // The picture falls away, and he is standing in the hole it left, as big as it was.
    C.setScale((region.height * 0.9) / C.size().h)
    C.pose("dark")
    C.show(region.left + region.width / 2, region.top + region.height - 4)
    void K.fall(scrap)
    A.sting(0.25)
    await sleep(160)
    C.pose("scheme")
    await sleep(500)
  } else {
    C.show(window.innerWidth * 0.72, window.innerHeight * 0.75)
    C.pose("scheme")
    A.play("two-bits", { gain: 0.35 })
  }
  C.face("left")
  await C.say("You typed it.", { mood: "sweet2", hold: 600 })
  await C.say("corte cut --site.\nThe whole site.", { mood: "scheme", hold: 700 })
  await C.dark(2)
  await C.say("Hold still.", { mood: "idle", hold: 300 })
  C.hush()
  C.setScale(1)

  // The talkie button: not yet.
  const talkie = $$("#app main button").filter(visible)[0]
  if (talkie) {
    await goTo(talkie)
    C.face(talkie.getBoundingClientRect().left < C.state.x ? "left" : "right")
    void C.say("A talkie? Not yet.", { mood: "bend", hold: 400 })
    await snip(talkie, { collapse: "hide", page: "home" })
    await sleep(300)
  }

  // The nav.
  const links = $$("#app header nav a").filter(visible)
  if (links.length) {
    const r = links[0].parentElement.getBoundingClientRect()
    const { h } = C.size()
    await C.hop(Math.min(window.innerWidth - 60, r.left + r.width * 0.5), r.bottom + h + 24)
    C.face("left")
    void C.say("You won't need a map.", { mood: "scheme", hold: 300 })
    await snipAll(links, { collapse: "inline", ms: 200, page: "header" })
  }

  // The headline, re-spliced: "Give your agent a film studio." becomes "Give me your film studio."
  const h = title()
  if (h) {
    const lead = h.parentElement?.querySelector("p") ?? $("#app main p")
    await goTo(h)
    C.face(h.getBoundingClientRect().left < C.state.x ? "left" : "right")
    await C.say("This headline's wrong.", { mood: "scheme", hold: 300 })
    const give = K.wrap(K.findText(h, "Give"))
    const agent = K.wrap(K.findText(h, "agent"))
    const a = K.wrap(K.findText(h, "a"))
    if (give && agent) {
      await snipAll([agent, a].filter(Boolean), { collapse: "inline", page: "home" })
      const m = K.ransom("m", -5)
      const e = K.ransom("e", 6)
      e.classList.add("alt")
      give.after(" ", m, e)
      await sleep(120)
      await K.fly(K.letter(lead, "music", 0), m, { spin: 1 })
      await K.fly(K.letter(lead, "every", 0), e, { ms: 560 })
    }
    void C.clap()
    Ink.setLevel(0.22)
    await Ink.inkify(h)
    await C.say("There. Now it's honest.", { mood: "sweet2", hold: 700 })
    C.hush()
  }

  // The ticket: the reader's turn with the scissors.
  const ticket = $$("#app main a")
    .filter(visible)
    .find((a) => a.getBoundingClientRect().height > 30)
  if (ticket) {
    await goTo(ticket)
    C.face(ticket.getBoundingClientRect().left < C.state.x ? "left" : "right")
    C.pose("show")
    Ink.steady(true)
    void C.say("Your turn.\nTear the ticket.", { mood: "show", hold: 200 })
    const how = await want(ticket, 7000, {
      nagAt: 3600,
      nag: () => C.say("Click it. It's only a ticket.", { mood: "bend", hold: 200 }),
    })
    Ink.steady(false)
    if (how === "you") {
      A.play("chuckle-1", { gain: 0.5 })
      await K.cut(ticket, {
        ms: 260,
        collapse: "hide",
        page: "home",
        beforeRelease: () => A.play("clap", { gain: 0.8, rate: 1.1 }),
      })
      await C.say("Ooh. A natural.", { mood: "sweet2", hold: 500 })
    } else {
      await C.say("Too slow. Mine.", { mood: "scheme", hold: 200 })
      await snip(ticket, { collapse: "hide", page: "home" })
    }
  }

  // The rest of the hero, and the scrollbar becomes film.
  const rest = [h?.parentElement?.querySelector("p"), $$("#app main code").find(visible)].filter(visible)
  await snipAll(rest, { mode: "strip", collapse: "hide", ms: 300, page: "home" })
  const { w } = C.size()
  await C.hop(window.innerWidth - w / 2 - 34, window.innerHeight * 0.62)
  C.face("right")
  Ink.showStrip()
  A.play("roll", { gain: 0.7 })
  Ink.setLevel(0.38)
  void Ink.inkify(header())
  await C.say("Also, I fixed your scrollbar.", { mood: "show", hold: 600 })
  await C.say("Next door.", { mood: "scheme", hold: 300 })
  C.hush()
  await crossCut()
}

// ---------- take 2: a guide ----------

const take2 = async () => {
  await go(2)
  await slate(2, { click: false })
  Ink.setLevel(Math.max(Ink.getLevel(), 0.4))
  const h = title()
  const art = article()
  remember("docs", h?.textContent)
  void Ink.inkify(...$$("#app main > * nav"))

  // "Getting started" becomes "Getting cut".
  if (h) {
    await goTo(h)
    C.face("left")
    await C.say("Getting started?", { mood: "bend", hold: 250 })
    const word = K.wrap(K.findText(h, "started"))
    if (word) {
      await snip(word, { collapse: "inline", page: "docs" })
      await sleep(250)
      const c = K.ransom("c", -4)
      const u = K.ransom("u", 5)
      const t = K.ransom("t", -7)
      u.classList.add("alt")
      word.after(c, u, t)
      await K.fly(K.letter(art, "corte", 0), c, { ms: 520 })
      await K.fly(K.letter(art, "turns", 1), u, { ms: 480, spin: 1 })
      await K.fly(K.letter(art, "the", 0), t, { ms: 480 })
    }
    void C.clap()
    await Ink.inkify(h)
    await C.say("Getting cut.", { mood: "sweet2", hold: 500 })
  }

  // A word the reader must cut.
  const lie = K.wrap(K.findText(art, "pure")) ?? K.wrap(K.findText(art, "exact")) ?? K.wrap(K.findText(art, "function"))
  if (lie) {
    await scrollToEl(lie, 0.5)
    await goTo(lie)
    C.face(lie.getBoundingClientRect().left < C.state.x ? "left" : "right")
    Ink.steady(true)
    void C.say("One word here is lying.\nYou cut it.", { mood: "scheme", hold: 200 })
    const how = await want(lie, 13_000, {
      nagAt: 5500,
      nag: () => C.say(`“${lie.textContent}”.\nNothing here is ${lie.textContent}.`, { mood: "bend", hold: 200 }),
    })
    Ink.steady(false)
    if (how === "you") {
      await K.cut(lie, {
        ms: 220,
        collapse: "inline",
        page: "docs",
        beforeRelease: () => A.play("clap", { gain: 0.8, rate: 1.1 }),
      })
      await C.say("See? You're good at this.", { mood: "sweet2", hold: 400 })
      await C.dark(2)
      await C.say("Too good.", { mood: "sweet2", hold: 400 })
    } else {
      await C.say("I'll do it.\nI always do it.", { mood: "idle", hold: 200 })
      await snip(lie, { collapse: "inline", page: "docs" })
    }
    C.hush()
  }

  // Down the guide, faster and faster.
  const heads = art ? $$("h2", art).slice(0, 3) : []
  const quips = ["Install. Gone.", "A first film? Not yours.", "Faster."]
  for (let i = 0; i < heads.length; i++) {
    const head = heads[i]
    await scrollToEl(head, 0.3)
    await goTo(head)
    C.face("left")
    void C.say(i === 0 ? quips[0] : i === 1 ? quips[1] : quips[2], { mood: i === 2 ? "lunge" : "scheme", hold: 200 })
    const next = head.nextElementSibling
    const pre = $$("pre", head.parentElement).find(
      (p) => p.getBoundingClientRect().top > head.getBoundingClientRect().top,
    )
    await snip(head, { mode: "strip", collapse: "block", ms: 260, page: "docs" })
    if (next && next !== pre && visible(next)) {
      await snip(next, { mode: "strip", collapse: "block", ms: 220, page: "docs" })
    }
    if (pre && visible(pre)) await snip(pre, { mode: "strip", collapse: "block", ms: 260, page: "docs" })
    Ink.setLevel(0.45 + i * 0.07)
  }
  C.hush()

  // The guides themselves.
  window.scrollTo({ top: 0, behavior: "smooth" })
  await sleep(500)
  const guides = $$("#app main nav").filter(visible)[0]
  if (guides) {
    await goTo(guides)
    C.face("left")
    void C.say("No guides.\nI'm the guide.", { mood: "sign", hold: 300 })
    await snip(guides, { collapse: "hide", ms: 520, page: "docs" })
    await sleep(400)
  }
  await C.say("Now the reference.\nWhere they keep my name.", { mood: "scheme", hold: 400 })
  C.hush()
  await crossCut()
}

// ---------- take 3: an API page, and the ruin ----------

const blocksOf = (root) => {
  // The pieces a page is made of: big containers opened up until each piece is about a screen.
  const out = []
  const walk = (el, depth) => {
    const r = el.getBoundingClientRect()
    if (r.height < 8 || r.width < 8 || r.bottom < 0 || r.top > window.innerHeight) return
    if (r.height > window.innerHeight * 0.9 && el.children.length > 0 && depth < 5) {
      for (const child of el.children) walk(child, depth + 1)
    } else out.push(el)
  }
  if (root) walk(root, 0)
  return out.filter(visible).slice(0, 26)
}

/** Takes the finale's marks off what the site shows now. */
const heal = (root = document) => {
  for (const el of $$("[data-finale-cut], [data-finale-fall], [data-finale-wanted]", root)) {
    el.removeAttribute("data-finale-cut")
    el.removeAttribute("data-finale-fall")
    el.removeAttribute("data-finale-wanted")
    for (const p of ["width", "min-width", "flex", "transition", "height"]) el.style.removeProperty(p)
  }
}

const take3 = async () => {
  await go(3)
  await slate(3, { click: false })
  Ink.setLevel(Math.max(Ink.getLevel(), 0.66))
  band ??= A.band({ gain: 0.32, dark: 1 })
  bed?.level(0.05)
  const h = title()
  remember("api", h?.textContent)
  void Ink.inkify(...$$("#app main > * > *"))

  if (h) {
    await goTo(h)
    C.face("left")
    await C.say(`${h.textContent.trim()}.\nThey named a page after me.`, { mood: "sign", hold: 600 })
  }

  // The exports in the margin, one snip each.
  const navs = $$("#app main nav").filter(visible)
  const margin = navs.length > 1 ? navs.at(-1) : undefined
  const names = (margin ? $$("a", margin) : $$("#app main article h3, #app main article dt"))
    .filter(visible)
    .slice(0, phone() ? 4 : 7)
  if (names.length) {
    await goTo(names[0])
    C.face(names[0].getBoundingClientRect().left < C.state.x ? "left" : "right")
    // An entry's name, without the one-letter mark of its kind in front.
    const named = (n) => {
      const mark = n.firstElementChild
      const text = n.textContent.trim()
      return mark && mark.textContent.trim().length <= 2 ? text.slice(mark.textContent.trim().length).trim() : text
    }
    void C.say(names.map(named).slice(0, 3).join(". ") + ".\nMine. All mine.", { mood: "scheme", hold: 200 })
    for (const n of names) {
      await K.cut(n, { ms: 150, collapse: "hole", page: "api", beforeRelease: () => A.snip(1.2, 1) })
    }
  }

  // Everything.
  C.hush()
  const { w, h: ch } = C.size()
  await C.hop(window.innerWidth / 2, window.innerHeight * 0.55 + ch / 2, { ms: 600, height: 160 })
  C.face("right")
  A.dread(3.4, 0.13)
  band?.dark(1, 0.3)
  await C.dark(4, { dim: 0.6 })
  await C.say("Now everything.", { mood: "dark", hold: 300 })
  C.hush()
  Ink.setLevel(0.85)
  const pieces = [header(), ...blocksOf(main()), footer()].filter(visible)
  C.pose("lunge")
  await Promise.all(
    pieces.map(async (el, i) => {
      await sleep(i * 120)
      await K.cut(el, {
        mode: "strip",
        collapse: "hide",
        ms: 340,
        clip: true,
        page: el === header() ? "header" : "api",
      })
      if (i % 3 === 0) void C.clap(90)
    }),
  )
  void w

  // The ruin.
  await sleep(500)
  ruin()
  A.play("crash", { gain: 0.5 })
  Ink.setLevel(1)
  await C.hop(window.innerWidth / 2, window.innerHeight * 0.62, { ms: 700, height: 120 })
  band?.dark(0.6, 1)
  A.play("swell", { gain: 0.4 })
  await C.say("There.", { mood: "sweet2", hold: 500 })
  await C.say("Isn't it beautiful?", { mood: "sweet2", hold: 1100 })
  C.hush()
  await sleep(500)
  await C.dark(3, { dim: 0.5 })
  await sleep(500)
}

/** Nothing left of the site: black, a spotlight, and the pile. */
const ruin = () => {
  html.classList.add("finale-ruin")
  const light = document.createElement("div")
  light.className = "finale-spot"
  holes.append(light)
}
const unruin = () => {
  html.classList.remove("finale-ruin")
  holes.replaceChildren()
}

// ---------- take 4: the cutting table ----------

const take4 = async () => {
  if (!html.classList.contains("finale-ruin")) ruin()
  band ??= A.band({ gain: 0.32, dark: 0.6 })
  Ink.setLevel(1)
  Ink.showStrip()
  const level = (l) => Ink.setLevel(l)
  await Table.run({
    texts: texts(),
    restore: async (key) => {
      if (key === "title") {
        band?.dark(0, 0.8)
        band?.level(0.5)
        bed?.stop(0.8)
        A.play("sparkle", { gain: 0.5 })
        unruin()
        await go(1)
        heal()
        await K.flyBack("header", { ms: 600 })
        level(0.8)
      } else if (key === "home") {
        await go(1)
        heal()
        await K.flyBack("home", { ms: 700 })
        level(0.6)
      } else if (key === "docs") {
        await go(2)
        heal()
        await K.flyBack("docs", { ms: 700 })
        level(0.4)
      } else if (key === "api") {
        await go(4)
        heal()
        await K.flyBack("api", { ms: 700 })
        level(0.2)
      } else if (key === "credits") {
        const foot = footer()
        heal()
        raise(5)
        if (foot) {
          // The credits: the foot of the page (which grows as it's read, so until it holds still).
          for (let i = 0, last = -1; i < 12; i++) {
            const bottom = document.documentElement.scrollHeight - window.innerHeight
            if (bottom === last) break
            last = bottom
            jump(bottom)
            await sleep(90)
          }
        }
        await K.flyBack(undefined, { ms: 700 })
        Ink.uninkAll()
        level(0)
        Ink.showStrip(false)
      }
    },
  })
}

const finish = async () => {
  // A bow, the beret, and the end.
  const { h } = C.size()
  await C.hop(window.innerWidth / 2, Math.min(window.innerHeight - 40, window.innerHeight * 0.5 + h / 2), {
    ms: 600,
    height: 140,
  })
  C.face("right")
  C.crown(true)
  A.play("swell", { gain: 0.5 })
  await C.say("That's a wrap.\nProjectionist: you.", { mood: "show", hold: 1400 })
  C.hush()
  const end = document.createElement("div")
  end.className = "finale-end"
  end.innerHTML = `<div><b>The End</b><small>corte cut --site · projectionist: you</small></div>`
  stage.append(end)
  await sleep(30)
  end.classList.add("on")
  A.play("bell", { gain: 0.5 })
  await sleep(1900)
  const iris = document.createElement("div")
  iris.className = "finale-iris"
  stage.append(iris)
  band?.stop(1.2)
  await iris
    .animate([{ "--r": "120vmax" }, { "--r": "0vmax" }], { duration: 900, easing: "ease-in", fill: "forwards" })
    .finished.catch(() => {})
  iris.style.background = "#000"
  iris.style.mask = "none"
  iris.style.webkitMask = "none"
  sessionStorage.removeItem(TEXTS)
  raise(5)
  await sleep(250)
  location.replace("/")
}

// ---------- a take loaded fresh: what the takes before it left behind ----------

const aftermath = (n) => {
  if (n >= 2) {
    for (const a of $$("#app header nav a")) a.setAttribute("data-finale-cut", "gone")
    Ink.setLevel(n === 2 ? 0.38 : 0.66)
    Ink.showStrip()
    void Ink.inkify(header())
  }
}

export const run = async () => {
  if (started) return
  started = true
  window.__finale = {
    get take() {
      return take
    },
  }
  take = Math.min(4, Math.max(1, Number(new URLSearchParams(location.search).get("take")) || 1))
  A.prefetch()
  void C.ready()
  addEventListener("wheel", hold, { passive: false })
  addEventListener("touchmove", hold, { passive: false })
  addEventListener("keydown", holdKeys)
  addEventListener("click", exits, true)
  addEventListener("popstate", back)
  await styled
  held = true
  window.secretoSite?.pause(true)
  jump(0)
  // A fresh page: the reader rolls it.
  if (take > 1 && location.pathname !== PAGES[take]) await go(take)
  aftermath(take)
  await slate(take, { click: true })
  if (take > 1) bed = A.loop("clatter", { gain: 0.07 })
  if (take <= 1) await take1()
  if (take <= 2) await take2()
  if (take <= 3) await take3()
  await take4()
  await finish()
}
