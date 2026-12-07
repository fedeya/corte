// The rebuild: the site's pieces lie on a cutting table as the clips of a film, out of order. Put
// them in order (drag one onto its place, or tap two to swap them) and roll it: as the playhead
// crosses each clip, that part of the site comes back. THE CUT's editor.js, simplified.

import * as A from "./finale-audio.js"
import * as C from "./finale-actor.js"
import { floor, sleep, stage } from "./finale-stage.js"

const RIGHT = ["title", "home", "docs", "api", "credits"]
const START = ["api", "credits", "home", "title", "docs"]

const HINTS = [
  "A film starts with its title.",
  "And it ends with its credits.\nEven mine.",
  "The takes go in the order I cut them.\nOne. Two. Three.",
  "Title. Home. Docs. API. Credits.\nI'm begging you.",
]

/**
 * Opens the table and resolves once the reader has put the clips in order and the film has played
 * through. `texts` are what each clip shows; `restore(key)` brings that part of the site back while
 * the playhead is on it.
 */
export const run = ({ texts, restore }) =>
  new Promise((resolve) => {
    const order = [...START]
    let picked
    let tries = 0
    let solved = false
    let lastAct = performance.now()

    const table = document.createElement("div")
    table.className = "finale-table"
    table.innerHTML = `
      <div class="finale-table-head"><b>The cutting table</b><span><i>drag a clip onto its place · or </i>tap two to swap</span></div>
      <div class="finale-track"><div class="finale-playhead"></div></div>
      <p class="finale-table-hint"></p>`
    stage.append(table)
    const track = table.querySelector(".finale-track")
    const head = table.querySelector(".finale-playhead")
    const hint = table.querySelector(".finale-table-hint")

    const label = {
      title: "Title",
      home: "Take 1 · Home",
      docs: "Take 2 · Docs",
      api: "Take 3 · API",
      credits: "Credits",
    }
    const body = (key) => {
      const d = document.createElement("div")
      if (key === "title") {
        const img = document.createElement("img")
        img.src = "/brand/clac-icon.png"
        img.alt = ""
        const t = document.createElement("span")
        t.textContent = texts.title
        const inner = document.createElement("span")
        inner.append(img, t)
        d.append(inner)
      } else d.textContent = texts[key]
      return d
    }
    const clips = {}
    for (const key of RIGHT) {
      const clip = document.createElement("div")
      clip.className = "finale-clip"
      clip.dataset.key = key
      const s = document.createElement("small")
      s.textContent = label[key]
      clip.append(s, body(key))
      // The keyboard does what the hand does: Enter or Space picks a clip and swaps it with the
      // one picked; the arrows move it a place along.
      clip.tabIndex = 0
      clip.setAttribute("role", "button")
      clip.setAttribute("aria-label", `${label[key]}: Enter to pick or swap, arrows to move`)
      clip.addEventListener("pointerdown", grab)
      clip.addEventListener("keydown", key_)
      clips[key] = clip
    }
    const lay = () => {
      // Moving a clip in the page drops its focus: give it back.
      const focused = document.activeElement
      for (const key of order) track.append(clips[key])
      track.append(head)
      if (focused instanceof HTMLElement && focused.isConnected && track.contains(focused))
        focused.focus({ preventScroll: true })
    }
    lay()

    const stand = () => {
      const r = table.getBoundingClientRect()
      const small = window.innerWidth < 760
      return [small ? 56 : Math.max(90, r.left + 110), r.top + 6]
    }

    let talking = Promise.resolve()
    const line = (text, opts) => {
      talking = talking.then(() => C.say(text, opts))
      return talking
    }

    const moved = (before) => {
      // From where each clip was to where it is now.
      for (const key of order) {
        const was = before[key]
        const now = clips[key].getBoundingClientRect()
        if (Math.abs(was.left - now.left) > 1) {
          clips[key].animate([{ transform: `translateX(${was.left - now.left}px)` }, { transform: "none" }], {
            duration: 240,
            easing: "cubic-bezier(.3,1.3,.5,1)",
          })
        }
      }
    }
    const rects = () => Object.fromEntries(order.map((k) => [k, clips[k].getBoundingClientRect()]))

    const changed = () => {
      lastAct = performance.now()
      A.tape()
      if (order.join() === RIGHT.join()) return win()
      tries++
      const right = order.filter((k, i) => RIGHT[i] === k).length
      hint.textContent = `${right} of 5 in place`
      if (tries === 2 || tries === 4 || tries === 6 || tries === 9) {
        void line(HINTS[Math.min(HINTS.length - 1, tries / 2 - 1) | 0], { mood: tries > 5 ? "back" : "bend" })
      }
    }

    const swap = (a, b) => {
      const before = rects()
      const i = order.indexOf(a)
      const j = order.indexOf(b)
      order[i] = b
      order[j] = a
      lay()
      moved(before)
      void changed()
    }

    /** A tap, or Enter: pick the clip, put it back, or swap it with the one picked. */
    const tap = (key) => {
      const clip = clips[key]
      if (!picked) {
        picked = key
        clip.classList.add("picked")
        A.play("tock", { gain: 0.5, rate: 1.3 })
      } else if (picked === key) {
        clip.classList.remove("picked")
        picked = undefined
      } else {
        const other = picked
        clips[other].classList.remove("picked")
        picked = undefined
        swap(other, key)
      }
    }

    /** Moves `key` to place `to`, the others closing up behind it. */
    const place = (key, to) => {
      const from = order.indexOf(key)
      if (to === from || to < 0 || to >= order.length) return
      const before = rects()
      order.splice(from, 1)
      order.splice(to, 0, key)
      lay()
      moved(before)
      void changed()
    }

    function key_(e) {
      if (solved) return
      const key = e.currentTarget.dataset.key
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault()
        tap(key)
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault()
        if (picked) clips[picked].classList.remove("picked")
        picked = undefined
        place(key, order.indexOf(key) + (e.key === "ArrowLeft" ? -1 : 1))
      }
    }

    function grab(e) {
      if (solved) return
      const clip = e.currentTarget
      const key = clip.dataset.key
      e.preventDefault()
      clip.setPointerCapture?.(e.pointerId)
      const startX = e.clientX
      const all = rects()
      let dragging = false
      let ended = false
      let to = order.indexOf(key)
      const from = to
      const w = all[key].width
      const move = (m) => {
        const dx = m.clientX - startX
        if (!dragging && Math.abs(dx) < 8) return
        if (!dragging) {
          dragging = true
          clip.classList.add("lift")
          if (picked) clips[picked].classList.remove("picked")
          picked = undefined
          A.play("slide-up", { gain: 0.2, rate: 1.5 })
        }
        clip.style.transform = `translate(${dx}px, -12px) rotate(${Math.max(-4, Math.min(4, dx / 40))}deg)`
        // Its place is the slot under its middle.
        const cx = all[key].left + w / 2 + dx
        to = order.findIndex((k) => cx >= all[k].left && cx < all[k].right)
        if (to < 0) to = cx < all[order[0]].left ? 0 : order.length - 1
        order.forEach((k, j) => {
          if (k === key) return
          let shift = 0
          if (from < to && j > from && j <= to) shift = -w - 4
          if (from > to && j >= to && j < from) shift = w + 4
          clips[k].style.transition = "transform .16s"
          clips[k].style.transform = shift ? `translateX(${shift}px)` : ""
        })
      }
      // A gesture ends once, by whichever comes first; both of its listeners go with it, so a later
      // gesture on the same clip never meets this one's leftovers.
      const end = (event) => {
        if (ended) return
        ended = true
        clip.removeEventListener("pointermove", move)
        clip.removeEventListener("pointerup", end)
        clip.removeEventListener("pointercancel", end)
        for (const k of order) {
          clips[k].style.transition = ""
          clips[k].style.transform = ""
        }
        clip.classList.remove("lift")
        // A canceled gesture (the browser took the pointer) leaves the clips as they were.
        if (event.type === "pointercancel") return
        if (!dragging) tap(key)
        else place(key, to)
      }
      clip.addEventListener("pointermove", move)
      clip.addEventListener("pointerup", end)
      clip.addEventListener("pointercancel", end)
    }

    const nag = setInterval(() => {
      if (solved) return
      const idle = performance.now() - lastAct
      if (idle > 11_000) {
        lastAct = performance.now()
        tries = Math.max(tries + 1, 2)
        void line(HINTS[Math.min(HINTS.length - 1, Math.floor(tries / 2) - 1)], { mood: "scheme" })
      }
    }, 1000)

    const win = async () => {
      solved = true
      clearInterval(nag)
      hint.textContent = "5 of 5 in place"
      A.play("bell", { gain: 0.6 })
      for (const k of order) clips[k].classList.add("taped")
      await talking
      await C.say("Title. Three takes. Credits.\nThat's a film.", { mood: "sweet2", hold: 900 })
      await C.say("Roll it.", { mood: "show", hold: 500 })
      C.hush()
      floor.style.transform = ""
      // The playhead crosses each clip; under it, that part of the site comes back.
      head.classList.add("on")
      const tr = track.getBoundingClientRect()
      for (const key of order) {
        const r = clips[key].getBoundingClientRect()
        clips[key].classList.add("lit")
        A.tick(1)
        const run = head.animate([{ left: `${r.left - tr.left}px` }, { left: `${r.right - tr.left - 3}px` }], {
          duration: 1500,
          easing: "linear",
          fill: "forwards",
        })
        await Promise.all([run.finished.catch(() => {}), restore(key)])
        clips[key].classList.remove("lit")
      }
      table.classList.remove("up")
      floor.style.transform = ""
      await sleep(500)
      table.remove()
      resolve()
    }

    requestAnimationFrame(() => {
      table.classList.add("up")
      // The pile on the floor rides up onto the table's edge, where it can be seen.
      floor.style.transition = "transform .6s cubic-bezier(.2,1.1,.4,1)"
      floor.style.transform = `translateY(${-table.offsetHeight + 18}px)`
    })
    void sleep(650).then(async () => {
      const [x, y] = stand()
      if (C.state.visible) await C.hop(x, y, { ms: 600, height: 140 })
      else C.show(x, y)
      C.face("right")
      await line("Put it back.\nAs a film. Everything's a film now.", { mood: "show", hold: 700 })
      lastAct = performance.now()
    })
  })
