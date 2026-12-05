import { Composition, Film, Video } from "corte"
import { keyAssets } from "../keys.ts"
import { Dust, font, fps, onTwos, Print, Printed } from "../look.ts"
import { Crowned, cues, floor, Shadow, Stage } from "../stage.ts"
import { Boards, Curtains, Spotlight } from "../typewriter.ts"

// The page's hero: the stage before the show. The curtains are up, the boards are down, and Clac,
// in the director's beret, waits in the light at the right, breathing, for the reader to scroll.
// The left of the wall is left bare for the page's words. Two seconds that loop.
//
//   bun run corte render examples/rollo/reel/Hero.ts --output examples/rollo/out/reel/hero.mp4

/** Where Clac stands: the right third, clear of the words. */
const clacX = 990

const Waiting = Video.view({
  name: "Waiting",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const t = onTwos(now) / fps
    // A breath a second: it rises on the in-breath and settles, so the loop meets itself.
    const breath = Math.sin(Math.PI * t) ** 2
    return Printed(
      h,
      now,
      h.group(
        Stage(h, false),
        Boards(h, 1),
        Curtains(h, 1, 0),
        Spotlight(h, clacX, 0.7, 260),
        Shadow(h, clacX, 170),
        Crowned(h, "clac-idle", clacX, floor, 560, 1 - 0.022 * breath),
        Dust(h, now.frame),
      ),
    )
  },
})

export default Film.composition({
  video: { width: 1440, height: 1050, fps },
  assets: { fonts: [font.sign], images: keyAssets, sources: [Print] },
  timeline: () => Film.shot(Waiting, cues([]), { length: "2 seconds" }),
}).pipe(Composition.entry)
