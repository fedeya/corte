// What the secret path does to the site around every page (App.ts): the links Clac cuts and where
// they fall, the signature once the site is spliced back, the copy that comes back with a word cut,
// and Clac's greeting in the console.

import { Command, Component, Mount } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Console, Effect, Random, Schema, Stream } from "effect"
import { effects, nudges, voice, type Secret } from "./Secret.ts"
import styles from "./site.module.css"

/**
 * The links Clac cuts, by how many cuts' worth (`effects(secret).links`): the top bar's and the
 * footer's, by where they go, so a page that renders again keeps them cut.
 */
export const cutLinks = (
  secret: Secret,
  links: {
    readonly features: string
    readonly agents: string
    readonly api: string
    readonly guides: ReadonlyArray<string>
  },
) => {
  const cuts = effects(secret).links
  return new Set(
    [
      ...(cuts >= 1 ? [links.features, links.agents, links.guides[3]] : []),
      ...(cuts >= 2 ? [links.api, links.guides[0]] : []),
    ].filter((href) => href !== undefined),
  )
}

/** Where a fallen link lies, the same every time for the same link. */
const seedOf = (href: string) => Array.from(href).reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7)

/** The links he cut, in a heap at the bottom of the page: still links, still clickable. */
export const Floor = <M>(h: Html.H<M>, fallen: ReadonlyArray<{ readonly label: string; readonly href: string }>) =>
  fallen.length === 0
    ? null
    : h.div
        .class(styles.floor)
        .attr("aria-label", "Cut links")
        .children(
          ...fallen.map((link, index) => {
            const seed = seedOf(link.href)
            const side = index % 5 === 3
            return h.a
              .class(side ? `${styles.fallen} ${styles.side}` : styles.fallen)
              .attr("href", link.href)
              .attr("style", `--turn:${side ? -78 : (seed % 25) - 12}deg;--seed:${seed % 9}`)
              .children(link.label)
          }),
        )

/** The site spliced back, signed; "uncut" forgets the whole path. */
export const Signed = <M>(h: Html.H<M>, uncut: M) =>
  h.p
    .class(styles.signed)
    .children("Projectionist: you · ", h.button.attr("type", "button").on("click", uncut).children("uncut"))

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

/** What he says as a page opens, by how many pokes are found. */
const greetings = [
  "you can see me. I can't see you. yet.",
  "one down. I felt that.",
  "you're poking holes in my picture.",
  "one more and I take the whole thing.",
  "it's mine now.",
]

/**
 * Clac in the console as the site opens: himself in ink and a line for how far the reader went;
 * a little later, under whatever the page logs as it opens, a nudge toward a poke still to find.
 * On a spliced site, only that the house lights are up.
 */
export const Greet = Command.make(
  "SecretoGreet",
  { args: { level: Schema.Int, next: Schema.NullOr(Schema.Literals(["logo", "hero", "moth", "seal"])) } },
  ({ level, next }) =>
    Effect.gen(function* () {
      if (level >= 5) {
        yield* Console.log("%cProjectionist: you.%c the house lights are up. nothing is cut.", voice.said, voice.aside)
        return Component.noop
      }
      yield* Console.log(
        `%c${clac}`,
        "font-family:ui-monospace,Menlo,monospace;font-size:11px;line-height:1.15;color:#141311",
      )
      yield* Console.log(`%c${greetings[Math.min(4, level)] ?? ""}`, voice.said)
      if (next !== null) {
        yield* Effect.andThen(Effect.sleep("2400 millis"), Console.log(`%c${nudges[next]}`, voice.aside))
      }
      return Component.noop
    }),
)

/**
 * Now and then, while the tiny Clac is on the site, a sentence copied from a page comes back with
 * a word cut: the first copy, then about one in three. Code is copied as it is.
 */
export const CutCopies = Mount.makeStream(
  "SecretoCutCopies",
  { args: { on: Schema.Boolean } },
  (main: HTMLElement, args, changes) =>
    Stream.callback<never>(() =>
      Effect.gen(function* () {
        let on = args.on
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => (on = next.on))).pipe(Effect.forkScoped)
        // The listener answers inside the event, so it rolls there, with the mount's own services.
        const services = yield* Effect.context<never>()
        const roll = () => Effect.runSyncWith(services)(Random.next)
        let copies = 0
        const copy = (event: ClipboardEvent) => {
          const selection = document.getSelection()
          const text = selection?.toString() ?? ""
          const from = selection?.anchorNode?.parentElement
          if (!on || event.clipboardData === null || text.length < 16 || from?.closest("pre, code, input, textarea")) {
            return
          }
          copies++
          if (copies > 1 && roll() > 0.33) return
          const words = [...text.matchAll(/[A-Za-z]{4,}/g)].slice(1)
          const word = words[Math.floor(roll() * words.length)]
          if (word === undefined) return
          event.clipboardData.setData(
            "text/plain",
            text.slice(0, word.index) + "[cut]" + text.slice(word.index + word[0].length),
          )
          event.preventDefault()
        }
        main.addEventListener("copy", copy)
        yield* Effect.addFinalizer(() => Effect.sync(() => main.removeEventListener("copy", copy)))
      }),
    ),
)
