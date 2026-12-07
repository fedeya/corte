import { Composition, Film, Video } from "corte-video"
import { keyAssets } from "../keys.ts"
import { Dust, font, type Format, fps, Print, Printed, Picture, wide } from "../look.ts"
import { Crowned, cues, Flat, Shadow, Stage } from "../stage.ts"
import { Boards, Curtains, Spotlight } from "../typewriter.ts"
import { heroClac } from "./Hero.ts"

// The page's hero once the reader has seen the cartoon to its cut: the same stage, Clac where it
// waited, but it knows you've seen, so it doesn't bother with the sweet face. It rubs its gloves,
// chuckling on twos, the house lights a little down. Two seconds that loop.
//
//   bun run corte render examples/rollo/reel/HeroKnown.ts --output examples/rollo/out/reel/hero-known.mp4
//   bun run corte render examples/rollo/reel/tall/HeroKnown.ts --output examples/rollo/out/tall/hero-known.mp4

export const heroKnown = (f: Format) => {
  const clac = heroClac(f)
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
        f,
        now,
        Picture(h).children(
          Stage(h, f, false),
          Boards(h, f, 1),
          Curtains(h, f, 1, 0),
          Flat(h, f, "#000000").style({ opacity: 0.22 }),
          Spotlight(h, f, clac.x, 0.7, 260, clac.ground),
          Shadow(h, f, clac.x, 170, clac.ground + 4),
          Crowned(h, "clac-scheme", clac.x, clac.ground, clac.tall, 1 - 0.02 * chuckle),
          Dust(h, f, now.frame),
        ),
      )
    },
  })
  return Film.composition({
    video: { width: f.width, height: f.height, fps },
    assets: { fonts: [font.sign], images: keyAssets, sources: [Print] },
    timeline: () => Film.shot(Known, cues([]), { length: "2 seconds" }),
  })
}

export default heroKnown(wide).pipe(Composition.entry)
