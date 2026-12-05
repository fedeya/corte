import { Composition, Film, Video } from "corte"
import { keyAssets } from "../keys.ts"
import { Dust, font, fps, Print, Printed } from "../look.ts"
import { Crowned, cues, Flat, floor, Shadow, Stage } from "../stage.ts"
import { Boards, Curtains, Spotlight } from "../typewriter.ts"

// The page's hero once the reader has seen the cartoon to its cut: the same stage, Clac where it
// waited, but it knows you've seen, so it doesn't bother with the sweet face. It rubs its gloves,
// chuckling on twos, the house lights a little down. Two seconds that loop.
//
//   bun run corte render examples/rollo/reel/HeroKnown.ts --output examples/rollo/out/reel/hero-known.mp4

/** Where Clac stands in the hero (reel/Hero.ts). */
const clacX = 990

const Known = Video.view({
  name: "Known",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // Two chuckles a second, each a little hop of the shoulders, on twos.
    const t = (now.frame - (now.frame % 2)) / fps
    const chuckle = Math.abs(Math.sin(t * Math.PI * 2))
    return Printed(
      h,
      now,
      h.group(
        Stage(h, false),
        Boards(h, 1),
        Curtains(h, 1, 0),
        Flat(h, "#000000").style({ opacity: 0.22 }),
        Spotlight(h, clacX, 0.7, 260),
        Shadow(h, clacX, 170),
        Crowned(h, "clac-scheme", clacX, floor, 560, 1 - 0.02 * chuckle),
        Dust(h, now.frame),
      ),
    )
  },
})

export default Film.composition({
  video: { width: 1440, height: 1050, fps },
  assets: { fonts: [font.sign], images: keyAssets, sources: [Print] },
  timeline: () => Film.shot(Known, cues([]), { length: "2 seconds" }),
}).pipe(Composition.entry)
