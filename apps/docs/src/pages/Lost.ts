import { Mount } from "effect/ui"
import { Effect, Stream } from "effect"

// The lost page's joke: Clac, sweet and sorry the page isn't there, shows the other face for four
// frames, and is caught: the picture stays on the other face, chuckling to itself (a loop of its
// own, examples/rollo/reel/LostDark.ts), and the page says what really happened.

/** Where the four frames of the other face are in the loop, in seconds (examples/rollo/reel/Lost.ts). */
const darkAt = { from: 72 / 24, to: 76 / 24 }

/**
 * Gives the page away with Clac's face: it reads the frame the video is showing and, the first time
 * the other face is on, plays the caught loop over it, marks the node `dark` for good and stops
 * watching. It tells the page nothing.
 *
 * While the reader asks for less motion, whenever they ask, Clac holds still: sweet on its first
 * frame and no flash of the other face, or, once caught, on the caught loop's first frame.
 */
export const LostFace = Mount.makeStream("LostFace", {}, (node: HTMLElement) =>
  Stream.callback<never>(() =>
    Effect.gen(function* () {
      const video = node.querySelector<HTMLVideoElement>(".lost-sorry")
      const caught = node.querySelector<HTMLVideoElement>(".lost-caught")
      if (video === null || caught === null) return
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)")
      let handle = 0
      let dark = false
      const watch = (_now: number, frame: VideoFrameCallbackMetadata) => {
        if (frame.mediaTime >= darkAt.from && frame.mediaTime < darkAt.to) {
          // The caught loop starts on this very frame; it is shown once it is playing, so no frame
          // is ever blank, and the sweet one stops under it.
          void caught.play().then(() => {
            dark = true
            node.classList.add("dark")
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
