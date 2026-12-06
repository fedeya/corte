import { Mount } from "effect/ui"
import { Effect, Stream } from "effect"

// The lost page's joke: Clac, sweet and sorry the page isn't there, shows the other face for four
// frames, and is caught: the picture stays on the other face, chuckling to itself (a loop of its
// own, examples/rollo/reel/LostDark.ts), and the page says what really happened.

/** Where the four frames of the other face are in the loop, in seconds (examples/rollo/reel/Lost.ts). */
const dark = { from: 72 / 24, to: 76 / 24 }

/**
 * Gives the page away with Clac's face: it reads the frame the video is showing and, the first time
 * the other face is on, plays the caught loop over it, marks the node `dark` for good and stops
 * watching. It tells the page nothing.
 */
export const LostFace = Mount.makeStream("LostFace", {}, (node: HTMLElement) =>
  Stream.callback<never>(() =>
    Effect.gen(function* () {
      const video = node.querySelector<HTMLVideoElement>(".lost-sorry")
      const caught = node.querySelector<HTMLVideoElement>(".lost-caught")
      if (video === null || caught === null) return
      // Asked for less motion, the reader gets Clac still, sweet, and no flash of the other face.
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        video.pause()
        video.currentTime = 0
        return
      }
      let handle = 0
      const watch = (_now: number, frame: VideoFrameCallbackMetadata) => {
        if (frame.mediaTime >= dark.from && frame.mediaTime < dark.to) {
          // The caught loop starts on this very frame; it is shown once it is playing, so no frame
          // is ever blank, and the sweet one stops under it.
          void caught.play().then(() => {
            node.classList.add("dark")
            video.pause()
          })
        } else handle = video.requestVideoFrameCallback(watch)
      }
      handle = video.requestVideoFrameCallback(watch)
      yield* Effect.addFinalizer(() => Effect.sync(() => video.cancelVideoFrameCallback(handle)))
    }),
  ),
)
