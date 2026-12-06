import { Mount } from "effect/ui"
import type { Html } from "effect/ui/html"
import { Effect, Stream } from "effect"
import docs from "./docs.module.css"
import styles from "./Lost.module.css"

// The lost page's joke: Clac, sweet and sorry the page isn't there, shows the other face for four
// frames, and is caught: the picture stays on the other face, chuckling to itself (a loop of its
// own, examples/rollo/reel/LostDark.ts), and the page says what really happened.

/** Where the four frames of the other face are in the loop, in seconds (examples/rollo/reel/Lost.ts). */
const darkAt = { from: 72 / 24, to: 76 / 24 }

/**
 * Gives the page away with Clac's face: it reads the frame the video is showing and, the first time
 * the other face is on, plays the caught loop over it, marks the node `dark` for good and stops
 * watching. It tells the page nothing. Its node holds the two loops, sorry first, then caught.
 *
 * While the reader asks for less motion, whenever they ask, Clac holds still: sweet on its first
 * frame and no flash of the other face, or, once caught, on the caught loop's first frame.
 */
const LostFace = Mount.makeStream("LostFace", {}, (node: HTMLElement) =>
  Stream.callback<never>(() =>
    Effect.gen(function* () {
      const [video, caught] = node.querySelectorAll<HTMLVideoElement>("video")
      if (video === undefined || caught === undefined) return
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)")
      let handle = 0
      let dark = false
      const watch = (_now: number, frame: VideoFrameCallbackMetadata) => {
        if (frame.mediaTime >= darkAt.from && frame.mediaTime < darkAt.to) {
          // The caught loop starts on this very frame; it is shown once it is playing, so no frame
          // is ever blank, and the sweet one stops under it.
          void caught.play().then(() => {
            dark = true
            node.classList.add(styles.dark)
            video.pause()
          })
        } else handle = video.requestVideoFrameCallback(watch)
      }
      const follow = () => {
        const playing = dark ? caught : video
        if (reduce.matches) {
          video.cancelVideoFrameCallback(handle)
          playing.pause()
          playing.currentTime = 0
        } else {
          void playing.play().catch(() => {})
          if (!dark) handle = video.requestVideoFrameCallback(watch)
        }
      }
      follow()
      reduce.addEventListener("change", follow)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          reduce.removeEventListener("change", follow)
          video.cancelVideoFrameCallback(handle)
        }),
      )
    }),
  ),
)

/** The lost page: Clac sorry the page isn't there, until he's caught. `home` takes the reader home. */
export const Lost = <M>(h: Html.H<M>, home: M) =>
  h.section
    .class(styles.lost)
    .onMount(LostFace().pipe(Mount.map(() => home)))
    .children(
      // Clac, sorry the page isn't there, until he's caught: then the other face, chuckling.
      h.div
        .class(styles.screen)
        .children(
          h.video
            .attrs({
              src: "/rollo/lost/sorry.mp4",
              poster: "/rollo/lost/sorry.jpg",
              autoplay: "",
              loop: "",
              muted: "",
              playsinline: "",
              "aria-hidden": "true",
            })
            .children(),
          h.video
            .class(styles.caught)
            .attrs({
              src: "/rollo/lost/caught.mp4",
              preload: "auto",
              loop: "",
              muted: "",
              playsinline: "",
              "aria-hidden": "true",
            })
            .children(),
        ),
      h.p.class(docs.eyebrow).children("404"),
      // One line or the other shows, and display: none keeps the hidden one from screen readers.
      h.h1.children(
        h.span.class(styles.sweet).children("Sorry! This page isn't here."),
        h.span.class(styles.truth).children("It was."),
      ),
      h.p
        .class(styles.said)
        .children(
          h.span.class(styles.sweet).children("Clac says it was like that when he got here."),
          h.span.class(styles.truth).children("Clac cut it. What Clac cuts doesn't come back."),
        ),
      h.button.class(styles.button).on("click", home).children("Back to the top"),
    )
