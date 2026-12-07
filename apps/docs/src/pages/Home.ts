import { Mount, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"
import snippetHighlights from "virtual:corte-docs/snippets"
import { CodeSpans } from "../code.ts"
import { Highlights } from "../highlights.ts"
import {
  makeProjector,
  pictureFor,
  type Showing,
  stillsPicture,
  type Track,
  trackOf,
  upright,
} from "../rollo/cinema.ts"
import { cards, darks, end, silences, slows } from "../rollo/marks.ts"
import { parts } from "../rollo/reel.ts"
import { told } from "../rollo/told.ts"
import { SiteRoute } from "../routes.ts"
import { HeroDoor } from "../secreto/HeroDoor.ts"
import { darkAt, Moth } from "../secreto/Moth.ts"
import { install } from "../snippets.ts"
import styles from "./Home.module.css"

// The home as the Clac cartoon. It opens on the stage before the show, Clac waiting in the light
// and what corte is written on the wall; scrolling on dims the lights, and the reader's scroll turns
// the whole cartoon, in one go, up to its last card, where the way in is.

/** How far the page scrolls for a second of film here: a part of the cartoon is a few screens. */
const perSecond = 220
/** The site's top bar, which stays over the theatre. */
const topBar = 60
/** How far the page scrolls from the stage to the cartoon's first frame: the lights going down. */
const preroll = 900
const track = trackOf(parts, slows, perSecond)

/** The cartoon, in seconds of the reel: one chapter, the whole of it. */
const chapters = [{ from: 0, to: 94 }] as const

const pixelOf = (second: number) => track.pixelAt(0, second)
const lengthOf = (chapter: (typeof chapters)[number]) => pixelOf(chapter.to) - pixelOf(chapter.from)
const startOf = (part: number) => parts.slice(0, part).reduce((sum, film) => sum + film.seconds, 0)

/**
 * Plays the hero's loop, or holds it on its first frame while the reader asks for less motion: as
 * the preference changes too, not only when the page loads. Until the page knows, it holds.
 */
const HoldStill = Mount.makeStream(
  "HomeHoldStill",
  { args: { still: Schema.NullOr(Schema.Boolean) } },
  (video: HTMLVideoElement, _args, changes) =>
    changes.pipe(
      Stream.mapEffect(({ still }) =>
        Effect.sync(() => {
          if (still === true) {
            video.pause()
            video.currentTime = 0
          } else if (still === false) void video.play().catch(() => {})
        }),
      ),
      Stream.drain,
    ),
)

/**
 * How the window is, as it changes: held upright, a phone's, when the hero is staged for it; and
 * whether the reader asked for less motion, when the hero's loop holds still on its first frame.
 */
const Watching = Mount.makeStream("HomeWatching", {}, (_node: HTMLElement) =>
  Stream.callback<{ readonly upright: boolean; readonly still: boolean }>((queue) =>
    Effect.gen(function* () {
      const queries = {
        upright: window.matchMedia(upright),
        still: window.matchMedia("(prefers-reduced-motion: reduce)"),
      }
      const changed = () => Queue.offerUnsafe(queue, { upright: queries.upright.matches, still: queries.still.matches })
      changed()
      for (const query of Object.values(queries)) query.addEventListener("change", changed)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const query of Object.values(queries)) query.removeEventListener("change", changed)
        }),
      )
    }),
  ),
)

const HomeMessage = UiSchema.TaggedEnum({
  Opened: { sound: Schema.Boolean, cut: Schema.Boolean },
  Watched: { upright: Schema.Boolean, still: Schema.Boolean },
  Showed: {
    part: Schema.Finite,
    end: Schema.Boolean,
    turned: Schema.Boolean,
    heard: Schema.Boolean,
    film: Schema.Boolean,
    dark: Schema.NullOr(Schema.Int),
  },
  ClickedSound: {},
})

/** What the projector tells the page, and what the moth reads off it. */
type Shown = Omit<Showing, "second"> & {
  /** Whether the screen shows the film, the stage before it gone. */
  readonly film: boolean
  /** The dark stretch the reel is in, by its first still, or `null`. */
  readonly dark: number | null
}

/** The reel's stills a second, as the moth's table counts them. */
const stillsPerSecond = 12

const remembered = "rollo-sound"
/** Whether the reader has seen the cartoon to its cut, this visit. */
const seen = "clac-cut"

/**
 * What Clac cut, once the reader has seen it all: the site's own mark turns to the other face, in
 * the top bar and the tab. The page's hero shows Clac scheming (the model's `cut`).
 */
const markCut = () => {
  window.sessionStorage.setItem(seen, "1")
  document.documentElement.classList.add("clac-cut")
  document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.setAttribute("href", "/brand/clac-icon-dark.png")
}

const ReadPage = Mount.make("HomeReadPage", {}, (_node: HTMLElement) =>
  Effect.sync(() => {
    const cut = window.sessionStorage.getItem(seen) === "1"
    if (cut) markCut()
    return { sound: window.localStorage.getItem(remembered) === "on", cut }
  }),
)

/**
 * The projector for the whole page: the reel turns while a chapter is on the screen and holds
 * between them, its picture moving to whichever chapter's screen is in view.
 */
const Projection = Mount.makeStream(
  "HomeProjection",
  { args: { sound: Schema.Boolean } },
  (node: HTMLElement, args, changes) =>
    Stream.callback<Shown>((queue) =>
      Effect.gen(function* () {
        const screens = [...node.querySelectorAll<HTMLElement>(`.${styles.chapter}`)].map((element, index) => ({
          element,
          screen: element.querySelector<HTMLElement>(`.${styles.screen}`),
          chapter: chapters[index],
          top: 0,
        }))
        const measure = () => {
          // Where the page is when the chapter's screen sticks under the top bar.
          for (const entry of screens) entry.top = entry.element.getBoundingClientRect().top + window.scrollY - topBar
        }
        measure()
        /** The chapter the page is in or has last passed, and how far into it. */
        const at = (scrolled: number) => {
          let found = screens[0]
          for (const entry of screens) if (entry.top <= scrolled) found = entry
          return found
        }
        const onPage: Track = {
          pixels: track.pixels,
          pixelAt: track.pixelAt,
          secondAt: (scrolled) => {
            const entry = at(scrolled)
            if (entry?.chapter === undefined) return 0
            const into = Math.min(lengthOf(entry.chapter), Math.max(0, scrolled - entry.top - preroll))
            // Held on its own last frame at its end, not on the next part's first.
            return Math.min(entry.chapter.to - 0.5 / 24, track.secondAt(pixelOf(entry.chapter.from) + into))
          },
          showing: (scrolled) =>
            screens.some(
              (entry) =>
                entry.chapter !== undefined &&
                scrolled > entry.top - window.innerHeight &&
                scrolled < entry.top + preroll + lengthOf(entry.chapter) + window.innerHeight * 0.5,
            ),
        }
        // The reel staged wide, or tall on a phone held upright: the same 1128 stills, in the same time.
        const picture = pictureFor(window.matchMedia(upright), (tall) =>
          stillsPicture(
            document.body,
            tall
              ? { folder: "/rollo/frames-tall", count: 1128, fps: stillsPerSecond, width: 720, height: 1280 }
              : { folder: "/rollo/frames", count: 1128, fps: stillsPerSecond, width: 1440, height: 1050 },
          ),
        )
        const projector = makeProjector(parts, { darks, silences, end, track: onPage, picture })
        projector.sound(args.sound)
        let last = performance.now()
        let scrolled = window.scrollY
        let speed = 0
        let frame = 0
        let told = ""
        const unlock = () => projector.unlock()
        const gestures = ["pointerdown", "keydown", "touchend", "wheel"] as const
        for (const gesture of gestures) window.addEventListener(gesture, unlock, { passive: true })
        window.addEventListener("resize", measure)
        const turn = (time: number) => {
          const delta = Math.min(100, time - last)
          last = time
          // Pixels a second; a frame that took no time counts as a millisecond.
          const moved = Math.abs(window.scrollY - scrolled) / (Math.max(1, delta) / 1000)
          scrolled = window.scrollY
          speed += (moved - speed) * (1 - Math.exp(-delta / 90))
          // The lights: up on the stage at the top, down by the time the cartoon starts.
          const first = screens[0]
          const lights = first === undefined ? 1 : Math.min(1, Math.max(0, (scrolled - first.top) / preroll))
          if (first !== undefined) {
            first.element.style.setProperty("--lights", lights.toFixed(3))
            first.element.classList.toggle(styles.lit, lights < 0.25)
            // Gone once the lights are a third down: then its links are out of the tab order too.
            first.element.classList.toggle(styles.dim, lights >= 1 / 3)
          }
          // The picture goes to the last chapter whose screen has come into view.
          const near = at(scrolled + window.innerHeight)
          if (near?.screen !== undefined && near.screen !== null && picture.element.parentElement !== near.screen) {
            near.screen.prepend(picture.element)
          }
          const { second, ...showing } = projector.tick(window.scrollY, speed)
          if (showing.end && !document.documentElement.classList.contains("clac-cut")) markCut()
          // What the moth reads: whether the film shows (the stage has gone), and if Clac is dark in it.
          const shown = {
            ...showing,
            film: lights >= 0.6 && onPage.showing?.(scrolled) !== false,
            dark: darkAt(Math.floor(second * stillsPerSecond)),
          }
          const said = `${shown.part} ${shown.end} ${shown.turned} ${shown.heard} ${shown.film} ${shown.dark}`
          if (said !== told) {
            told = said
            Queue.offerUnsafe(queue, shown)
          }
          frame = requestAnimationFrame(turn)
        }
        frame = requestAnimationFrame(turn)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            cancelAnimationFrame(frame)
            for (const gesture of gestures) window.removeEventListener(gesture, unlock)
            window.removeEventListener("resize", measure)
            projector.close()
          }),
        )
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            window.localStorage.setItem(remembered, next.sound ? "on" : "off")
            projector.sound(next.sound)
            if (next.sound) projector.unlock()
          }),
        ).pipe(Effect.forkScoped)
      }),
    ),
)

/** What corte is, under the hero's title, and again on the last card. */
const lede =
  "Picture, 3D, voices, music and captions, all in TypeScript, and every step prints what an agent needs to check its own film."
const what =
  "corte turns one TypeScript file into a finished film: picture, 3D, voices, music, captions. Your agent writes it, and checks it."
const highlights = Schema.decodeUnknownSync(Highlights)(snippetHighlights)
/** The command that starts it all, highlighted at build. */
const installSpans = <M>(h: Html.H<M>) => CodeSpans(h, highlights, install.code, install.language)

/** The way in, as a picture palace sold it: a ticket, admit one. */
const Ticket = <M>(h: Html.H<M>, href: string) =>
  h.a.class(styles.ticket).attr("href", href).children(h.small.children("Admit one"), h.span.children("Get started"))

export const Home = Html.component({
  name: "Home",
  model: Schema.Struct({
    part: Schema.Finite,
    end: Schema.Boolean,
    turned: Schema.Boolean,
    sound: Schema.Boolean,
    heard: Schema.Boolean,
    /** Whether the reader has seen the cartoon to its cut: then the hero's Clac drops the sweet face. */
    cut: Schema.Boolean,
    /**
     * Whether the window is held upright, as last seen: `null` until the page is open. The hero's
     * video picks its source as it loads; turning the phone makes it again.
     */
    upright: Schema.NullOr(Schema.Boolean),
    /** How many times the phone has been turned since the page opened: the hero's video is made again each time. */
    turns: Schema.Int,
    /** Whether the reader asked for less motion: then the hero's loop doesn't play. `null` until the page knows. */
    still: Schema.NullOr(Schema.Boolean),
    /** Whether the screen shows the film, the stage before it gone: the moth is out. */
    film: Schema.Boolean,
    /** The dark stretch the reel is in, by its first still, or `null`. */
    dark: Schema.NullOr(Schema.Int),
  }),
  message: HomeMessage,
}).make({
  init: () => ({
    part: 0,
    end: false,
    turned: false,
    sound: false,
    heard: false,
    cut: false,
    upright: null,
    turns: 0,
    still: null,
    film: false,
    dark: null,
  }),
  update: {
    Opened: ($, { sound, cut }) => $.evolve({ sound, cut }),
    Watched: ($, { upright, still }) =>
      $.evolve({
        upright,
        still,
        turns: $.model.upright !== null && $.model.upright !== upright ? $.model.turns + 1 : $.model.turns,
      }),
    Showed: ($, showing) => $.evolve({ ...showing, cut: $.model.cut || showing.end }),
    ClickedSound: ($) => $.evolve({ sound: !$.model.sound }),
  },
  view: (h, { end: atEnd, sound, heard, cut, turns, still, film, dark }) => {
    const start = SiteRoute.print(SiteRoute.Guide({ params: { slug: "getting-started" } }))
    /** A chapter of the cartoon: a dark theatre the length of its scroll, its screen held in view. */
    const Chapter = (index: number) => {
      const chapter = chapters[index] ?? chapters[0]
      const last = index === chapters.length - 1
      return (
        h.div
          .class(styles.chapter)
          // The theatre ends as its last card fills the screen: no blank scroll after it.
          .attr("style", `height:calc(${Math.round(preroll + lengthOf(chapter))}px + 100vh - ${topBar}px)`)
          .children(
            h.div.class(styles.sticky).children(
              h.div.class(styles.screen).children(
                // The stage before the show, and what corte is, on its wall; once the reader has
                // seen the cut, Clac on it with the mask off: it knows you know. The still it opens
                // on, and over it the video, both in the prerendered page and both staged by the
                // browser for how the window is held, wide or tall, so the video loads, and shows
                // its first frame, before the page's script has run. It plays once the page knows
                // the reader hasn't asked for less motion. The video has no poster: until its first
                // frame it is clear and the still shows through.
                h.picture
                  .class(styles.heroStage)
                  .attr("aria-hidden", "true")
                  .children(
                    // AVIF, a third of the JPEG's bytes, where the browser reads it.
                    h.source.attrs({
                      media: upright,
                      type: "image/avif",
                      srcset: `/rollo/hero/${cut ? "known" : "stage"}-tall.avif`,
                    }),
                    h.source.attrs({ type: "image/avif", srcset: `/rollo/hero/${cut ? "known" : "stage"}.avif` }),
                    h.source.attrs({ media: upright, srcset: `/rollo/hero/${cut ? "known" : "stage"}-tall.jpg` }),
                    h.img.attrs({ src: `/rollo/hero/${cut ? "known" : "stage"}.jpg`, alt: "", fetchpriority: "high" }),
                  ),
                // A video picks its source once, as it loads: made again when the phone turns, or
                // when the reader has seen the cut, it picks again.
                h.video
                  .key(`${cut ? "known" : "stage"} ${turns}`)
                  .class(styles.heroStage)
                  .attrs({ preload: "auto", loop: "", muted: "", playsinline: "", "aria-hidden": "true" })
                  // As a property too: a video made after the page loaded is muted only by its
                  // property, and the browser plays one without a click only when it is muted.
                  .prop("muted", true)
                  .onMount(HoldStill({ still }))
                  .children(
                    h.source.attrs({
                      media: upright,
                      src: `/rollo/hero/${cut ? "known" : "stage"}-tall.mp4`,
                      type: "video/mp4",
                    }),
                    h.source.attrs({ src: `/rollo/hero/${cut ? "known" : "stage"}.mp4`, type: "video/mp4" }),
                  ),
                h.div
                  .class(styles.heroCopy)
                  .children(
                    h.h1.children("Give your agent a film studio."),
                    h.p.class(styles.heroLede).children(lede),
                    h.div
                      .class(styles.heroActions)
                      .children(Ticket(h, start), h.code.class(styles.install).children(...installSpans(h))),
                  ),
                h.p.class(styles.heroHint).children("↓ Scroll to roll the cartoon"),
                // Clac on the stage takes pokes while the lights are up.
                index === 0
                  ? h.div
                      .class(styles.doorway)
                      .children(HeroDoor(h, { key: "door", props: { still: cut ? "known" : "stage" } }))
                  : null,
                last
                  ? h.div
                      .class(atEnd ? `${styles.end} ${styles.on}` : styles.end)
                      .children(
                        h.p.class(styles.what).children(what),
                        h.code.class(styles.install).children(...installSpans(h)),
                        Ticket(h, start),
                      )
                  : null,
                // A moth loose on the film, the whole film long.
                index === 0 ? Moth(h, { key: "moth", props: { dark, film, still: still !== false } }) : null,
              ),
              // On a phone the screen is too small for the words written on it: they go under it
              // (beside it, held sideways), and only the title stays on the stage.
              last
                ? h.div
                    .class(styles.under)
                    .children(
                      h.div
                        .class(styles.underHero)
                        .children(
                          h.p.children(lede),
                          h.code.class(styles.install).children(...installSpans(h)),
                          Ticket(h, start),
                          h.p.class(styles.underHint).children("↓ Scroll to roll the cartoon"),
                        ),
                      h.div
                        .class(atEnd ? `${styles.underEnd} ${styles.on}` : styles.underEnd)
                        .children(
                          h.p.children(what),
                          h.code.class(styles.install).children(...installSpans(h)),
                          Ticket(h, start),
                        ),
                    )
                : null,
              h.div.class(styles.controls).children(
                h.button
                  .class(sound ? `${styles.sound} ${styles.on}` : styles.sound)
                  .attr("aria-pressed", sound ? "true" : "false")
                  .on("click", HomeMessage.ClickedSound())
                  .children(
                    h.span.children(sound ? "♪ Sound on" : "It's a talkie!"),
                    h.small.children(sound ? (heard ? "Click to mute" : "Click to hear it") : "Turn the sound on"),
                  ),
              ),
            ),
            // The cards to read, where the page settles when the reader stops near one; the last one is
            // where "Skip to the end" goes.
            ...cards
              .map((card) => startOf(card.part) + card.at)
              .filter((second) => second >= chapter.from && second < chapter.to)
              .map((second, index, all) =>
                h.div
                  .class(styles.snap)
                  .attr("id", last && index === all.length - 1 ? "cartoon-end" : "")
                  .attr("style", `top:${Math.round(preroll + pixelOf(second) - pixelOf(chapter.from))}px`)
                  .children(),
              ),
          )
      )
    }
    return h.div
      .class(styles.home)
      .onMount(Projection({ sound }).pipe(Mount.map((showing) => HomeMessage.Showed(showing))))
      .children(
        h.div.onMount(ReadPage().pipe(Mount.map((opened) => HomeMessage.Opened(opened)))).children(),
        h.div.onMount(Watching().pipe(Mount.map((window) => HomeMessage.Watched(window)))).children(),
        Chapter(0),
        // The cartoon in words, for a screen reader: the canvas says nothing.
        h.section
          .class(styles.visuallyHidden)
          .children(
            h.h2.children("The cartoon, told"),
            h.ol.children(
              ...told.map((beat) =>
                "card" in beat ? h.li.children(h.q.children(beat.card)) : h.li.children(beat.happens),
              ),
            ),
          ),
      )
  },
})
