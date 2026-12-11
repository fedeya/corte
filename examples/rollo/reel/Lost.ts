import { Composition, Film, Video } from "corte-video"
import { keyAssets } from "../keys.ts"
import { Dust, font, fps, onTwos, Print, Printed, Picture, wide } from "../look.ts"
import { Crowned, cues, Flat, glimpsed, Stage } from "../stage.ts"

// The lost page: Clac in close-up, as sweet as can be, sorry the page isn't there. Once a loop, for
// a sixth of a second, the other face. Four seconds that loop.
//
//   bun run corte render examples/rollo/reel/Lost.ts --output examples/rollo/out/reel/lost.mp4

/** When the other face flickers by, in seconds. */
const darkAt = 3

const Sorry = Video.view({
  name: "Sorry",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const dark = glimpsed(now, darkAt)
    // A breath a second, on twos, that meets itself at the loop.
    const breathe = Math.sin(onTwos(now).age * Math.PI * 2)
    return Printed(
      h,
      wide,
      now,
      Picture(h).children(
        Stage(h, wide, false),
        h.group
          .geometry({ at: { x: 720, y: dark ? 1400 : 1240 } })
          .style({ transform: { origin: { x: 0, y: 0 }, scale: dark ? 1.12 : 1, rotation: dark ? 0 : 1.2 * breathe } })
          .children(
            dark ? Crowned(h, "clac-dark", 0, 0, 1091) : Crowned(h, "clac-sweet2", 0, 0, 1000, 1 + 0.008 * breathe),
          ),
        ...(dark ? [Flat(h, wide, "#000000").style({ opacity: 0.42 })] : []),
        Dust(h, wide, now),
      ),
    )
  },
})

export default Film.composition({
  video: { width: 1440, height: 1050, fps },
  assets: { fonts: [font.sign], images: keyAssets, sources: [Print] },
  timeline: () => Film.shot(Sorry, cues([]), { length: "4 seconds" }),
}).pipe(Composition.entry)
