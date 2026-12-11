import { Composition, Film, Video } from "corte-video"
import { keyAssets } from "../keys.ts"
import { drawingOf, Dust, font, fps, onTwos, Print, Printed, Picture, wide } from "../look.ts"
import { Crowned, cues, Flat, Stage } from "../stage.ts"

// The lost page, once Clac is caught: the other face stays, chuckling to itself, shoulders going
// on twos, the light not quite steady. Two seconds that loop; its first frame is the sweet loop's
// dark frame (reel/Lost.ts), so the page can cut from one to the other without a jump.
//
//   bun run corte render examples/rollo/reel/LostDark.ts --output examples/rollo/out/reel/lost-dark.mp4

const Caught = Video.view({
  name: "Caught",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const t = onTwos(now).age
    // Two chuckles a second, each a little hop of the shoulders.
    const chuckle = Math.abs(Math.sin(t * Math.PI * 2))
    // The light dips now and then, as a lamp on a bad wire: on some of every twelve drawings.
    const flicker = [0, 0, 0.05, 0, 0, 0.1, 0, 0.03, 0, 0, 0.07, 0][drawingOf(now) % 12] ?? 0
    return Printed(
      h,
      wide,
      now,
      Picture(h).children(
        Stage(h, wide, false),
        h.group
          .geometry({ at: { x: 720, y: 1400 - 14 * chuckle } })
          .style({ transform: { origin: { x: 0, y: 0 }, scale: 1.12, rotation: 0.8 * Math.sin(t * Math.PI) } })
          .children(Crowned(h, "clac-dark", 0, 0, 1091, 1 - 0.012 * chuckle)),
        Flat(h, wide, "#000000").style({ opacity: 0.42 + flicker }),
        Dust(h, wide, now),
      ),
    )
  },
})

export default Film.composition({
  video: { width: 1440, height: 1050, fps },
  assets: { fonts: [font.sign], images: keyAssets, sources: [Print] },
  timeline: () => Film.shot(Caught, cues([]), { length: "2 seconds" }),
}).pipe(Composition.entry)
