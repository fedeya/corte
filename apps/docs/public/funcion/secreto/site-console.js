// Level 0, for everyone: Clac in the console, and a tab that minds being left.

const clac = String.raw`
        ______________________
       /_/ /_/ /_/ /_/ /_/ / /
      (_)____________________/
       ||____________________
       |/_/ /_/ /_/ /_/ /_/ /|
       |_____________________|
       |    .---.   .---.    |
       |   ( (@) ) ( (@) )   |
       |    '---'   '---'    |
       |         (_)         |
       |   \_____________/   |
       |    \___________/    |
       |_____________________|
            ||         ||
           (__)       (__)
`

const ink = "font-family:ui-monospace,Menlo,monospace;font-size:11px;line-height:1.15;color:#141311;"
const said = "font-family:ui-monospace,Menlo,monospace;font-size:12px;color:#141311;font-weight:bold;"
const aside = "font-family:ui-monospace,Menlo,monospace;font-size:11px;color:#8a857a;font-style:italic;"

/** What he says, by how many of the pokes (site-pokes.js) are found. */
const lines = {
  0: "you can see me. I can't see you. yet.",
  1: "one down. I felt that.",
  2: "you're poking holes in my picture.",
  3: "one more and I take the whole thing.",
  4: "it's mine now.",
}

/** `hint`: a nudge toward a poke not yet found, printed a little lower. */
export const greet = (level, hint) => {
  if (level >= 5) {
    console.log("%cProjectionist: you.%c the house lights are up. nothing is cut.", said, aside)
    return
  }
  console.log(`%c${clac}`, ink)
  console.log(`%c${lines[Math.min(4, level)]}`, said)
  // A bit lower: after whatever the page logs as it opens.
  if (hint) setTimeout(() => console.log(`%c${hint}`, aside), 2400)
}

/** Leaving the tab: "come back"; coming back: "I cut the part where you left.", then the page's own title. */
export const mindTheTab = (level) => {
  if (level() >= 5) return
  let own = document.title
  let restoring = 0
  const mine = new Set(["come back", "I cut the part where you left."])
  document.addEventListener("visibilitychange", () => {
    if (level() >= 5) return
    if (document.hidden) {
      clearTimeout(restoring)
      if (!mine.has(document.title)) own = document.title
      document.title = "come back"
    } else {
      document.title = "I cut the part where you left."
      restoring = setTimeout(() => {
        if (mine.has(document.title)) document.title = own
      }, 2600)
    }
  })
}
