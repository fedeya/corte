// A page's title, as the secret path leaves it: its last word crossed out and "cut" lettered over
// it by hand once the seal is found, the pen doing it while you watch when the seal has just been
// knocked; and the tiny Clac leaning back on that word, until he's been seen and looked away from.

import { Mount, Subscription, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"
import { effects, Secreto } from "./Secret.ts"
import { Leaning } from "./tiny.ts"
import styles from "./CutTitle.module.css"

const CutTitleMessage = UiSchema.TaggedEnum({
  /** The seal was just knocked: the title is signed again, while the reader watches. */
  SignedTitle: { done: Schema.Int },
  WroteTitle: {},
  SawTiny: {},
  LeftTiny: {},
})

/**
 * Tells when the tiny Clac has been on the screen, and when, after that, he's out of it: then he's
 * gone, the way someone you caught looking does.
 */
const Watched = Mount.makeStream("SecretoTinyWatched", {}, (node: HTMLElement) =>
  Stream.callback<"seen" | "left">((queue) =>
    Effect.gen(function* () {
      let seen = false
      const watcher = new IntersectionObserver(([entry]) => {
        if (entry?.isIntersecting === true && !seen) {
          seen = true
          Queue.offerUnsafe(queue, "seen")
        } else if (entry?.isIntersecting === false && seen) Queue.offerUnsafe(queue, "left")
      })
      watcher.observe(node)
      yield* Effect.addFinalizer(() => Effect.sync(() => watcher.disconnect()))
    }),
  ),
)

/** The title split at its last word, the full stop or question mark after it kept apart. */
const split = (text: string) => {
  const match = /^(.*?)(\S+?)([.!?]?)\s*$/s.exec(text)
  return match === null
    ? { before: "", word: text, after: "" }
    : { before: match[1] ?? "", word: match[2] ?? "", after: match[3] ?? "" }
}

/**
 * A page's `h1`, with what the secret path does to its last word. `code` sets it as code, as a
 * module's name is.
 */
export const CutTitle = Html.component({
  name: "CutTitle",
  props: Schema.Struct({ text: Schema.String, code: Schema.Boolean }),
  model: Schema.Struct({
    /** The pokes done when the title was last signed while the reader watched. */
    signed: Schema.Int,
    writing: Schema.Boolean,
    /** Whether the tiny Clac was seen here, and whether he's left since. */
    seen: Schema.Boolean,
    gone: Schema.Boolean,
  }),
  message: CutTitleMessage,
  reads: {
    secreto: {
      owner: Secreto,
      onChange: (secret) => (secret.last === "seal" ? CutTitleMessage.SignedTitle({ done: secret.done }) : undefined),
    },
  },
}).make({
  init: () => ({ signed: 0, writing: false, seen: false, gone: false }),
  update: {
    SignedTitle: ($, { done }) => (done > $.model.signed ? $.evolve({ signed: done, writing: true }) : $.model),
    WroteTitle: ($) => $.evolve({ writing: false }),
    SawTiny: ($) => $.evolve({ seen: true }),
    LeftTiny: ($) => $.evolve({ gone: $.model.seen }),
  },
  subscriptions: ({ model }) => [
    model.writing &&
      Subscription.make("write", model.signed, () =>
        Stream.fromEffect(Effect.as(Effect.sleep("1700 millis"), CutTitleMessage.WroteTitle())),
      ),
  ],
  view: (h, { writing, gone }) => {
    const secret = h.reads.secreto
    const on = effects(secret)
    const { before, word, after } = split(h.props.text)
    // While the seal is a poke still to find, he sits on it instead (marks.ts).
    const onSeal = secret.found.includes("hero") && !secret.found.includes("seal") && !secret.spliced
    const last = h.span.class(on.title ? `${styles.word} ${writing ? styles.writing : ""}` : styles.word).children(
      word,
      on.title
        ? h.svg
            .class(styles.strike)
            .attrs({ viewBox: "0 0 100 10", preserveAspectRatio: "none", "aria-hidden": "true" })
            .children(
              h.path.attrs({ pathLength: "100", d: "M-2 6.5C20 4.6 45 6.8 70 4.4S96 5.5 102 3.6" }),
              h.path.attrs({ pathLength: "100", d: "M0 4.2C25 6.2 52 3.6 78 6S95 5 101 6.4" }),
            )
        : null,
      on.title
        ? h.img.class(styles.cut).attrs({ src: "/secreto/cut.png", alt: "", width: "368", height: "200" })
        : null,
    )
    const tiny =
      on.tiny && !onSeal && !gone
        ? h.span
            .class(styles.tiny)
            .onMount(
              Watched().pipe(
                Mount.map((now) => (now === "seen" ? CutTitleMessage.SawTiny() : CutTitleMessage.LeftTiny())),
              ),
            )
            .children(Leaning(h))
        : null
    return h.props.code
      ? h.h1.children(h.code.children(before, last, after), tiny)
      : h.h1.children(before, last, after, tiny)
  },
})
