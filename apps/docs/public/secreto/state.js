// How far the visitor went down the secret path, kept in local storage so every page of the site
// and the terminal under it (/under) read and raise the same thing.
//
// level 0    the home, as it is
// level 1–4  how many of the four pokes were found (POKES); each one leaves Clac a little more loose
//            on the site (site-infect.js)
// level 5    Clac cut the site, and it was spliced back: it's signed "Projectionist: you"

const KEY = "corte-secreto"

const blank = () => ({ level: 0, found: [], visits: 0, since: Date.now() })

/**
 * The pokes on the real site (site-pokes.js), found in any order: the top bar's logo tapped three
 * times, the hero's Clac tapped three times, the moth on the cartoon, the footer's seal tapped three
 * times. Each one found raises the level by one; all four, and Clac cuts the site.
 */
export const POKES = ["logo", "hero", "moth", "seal"]

/** The visitor's state, as stored, or a blank one. */
export const read = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null")
    if (raw && typeof raw.level === "number") return { ...blank(), ...raw }
  } catch {
    // Unreadable, or storage blocked: start blank.
  }
  return blank()
}

const write = (state) => {
  localStorage.setItem(KEY, JSON.stringify(state))
  window.dispatchEvent(new CustomEvent("corte-secreto", { detail: state }))
  return state
}

/**
 * Raises the level to at least `level`; never lowers it. At 5 the site is spliced back clean, so
 * the effects woken before it go too; a poke done after wakes its own again.
 */
export const raise = (level) => {
  const state = read()
  if (level >= 5) sessionStorage.removeItem(WOKEN)
  return state.level >= level ? state : write({ ...state, level })
}

/** Keeps a poke found, and raises the level to how many are found; never lowers it. */
export const find = (poke) => {
  const state = read()
  const found = Array.isArray(state.found) ? state.found : []
  if (found.includes(poke)) return state
  const next = [...found, poke]
  return write({ ...state, found: next, level: Math.max(state.level, next.length) })
}

/** Whether `poke` has been found. */
export const hasFound = (poke, state = read()) => Array.isArray(state.found) && state.found.includes(poke)

const WOKEN = "corte-secreto-woken"
const wokenNow = () => {
  try {
    const list = JSON.parse(sessionStorage.getItem(WOKEN) ?? "[]")
    return Array.isArray(list) ? list : []
  } catch {
    // Unreadable: nothing woken.
    return []
  }
}
/** Marks a poke done again in this visit: its effect comes back, even once the site was cut. */
export const wake = (poke) => {
  const list = wokenNow()
  if (!list.includes(poke)) sessionStorage.setItem(WOKEN, JSON.stringify([...list, poke]))
  // The stored state may not change, but what's on the page does: tell it.
  window.dispatchEvent(new CustomEvent("corte-secreto", { detail: read() }))
}
/** Whether `poke` was done again in this visit. */
export const woken = (poke) => wokenNow().includes(poke)

/** Counts a visit to the real site (once per tab session). */
export const visit = () => {
  if (sessionStorage.getItem(KEY)) return read()
  sessionStorage.setItem(KEY, "1")
  const state = read()
  return write({ ...state, visits: state.visits + 1 })
}

/** Forgets everything: the "uncut" link. */
export const reset = () => {
  localStorage.removeItem(KEY)
  sessionStorage.removeItem(KEY)
  sessionStorage.removeItem(WOKEN)
  return write(blank())
}

/** Where each door leads, so every page links the same ones. */
export const doors = { home: "/", terminal: "/under", cut: "/?corte=cut" }

// For poking at it from the console while building: `secreto.read()`, `secreto.raise(3)`.
window.secreto = { read, raise, reset, doors, find, hasFound, POKES }
