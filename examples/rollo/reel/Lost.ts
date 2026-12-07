import { Composition, Film, Video } from "corte-video"
import { keyAssets } from "../keys.ts"
import { Dust, font, fps, Print, Printed, Picture, wide } from "../look.ts"
import { Crowned, cues, Flat, Stage } from "../stage.ts"

// The lost page: Clac in close-up, as sweet as can be, sorry the page isn't there. Once a loop, for
// four frames, the other face. Four seconds that loop.
//
//   bun run corte render examples/rollo/reel/Lost.ts --output examples/rollo/out/reel/lost.mp4

/** The four frames of the other face, from this frame. */
const darkAt = 72

const Sorry = Video.view({
  name: "Sorry",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const t = now.frame / fps
    const dark = now.frame >= darkAt && now.frame < darkAt + 4
    // A breath a second, on twos, that meets itself at the loop.
    const breathe = Math.sin((Math.floor(t * 12) / 12) * Math.PI * 2)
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
        Dust(h, wide, now.frame),
      ),
    )
  },
})

export default Film.composition({
  video: { width: 1440, height: 1050, fps },
  assets: { fonts: [font.sign], images: keyAssets, sources: [Print] },
  timeline: () => Film.shot(Sorry, cues([]), { length: "4 seconds" }),
}).pipe(Composition.entry)
