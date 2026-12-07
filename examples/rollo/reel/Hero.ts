import { Composition, Film, Video } from "corte-video"
import { keyAssets } from "../keys.ts"
import { Dust, font, type Format, fps, onTwos, per, Print, Printed, Picture, wide } from "../look.ts"
import { Crowned, cues, Shadow, Stage } from "../stage.ts"
import { Boards, Curtains, Spotlight } from "../typewriter.ts"

// The page's hero: the stage before the show. The curtains are up, the boards are down, and Clac,
// in the director's beret, waits in the light, breathing, for the reader to scroll. The wall it
// leaves bare is for the page's words: the left of the wide stage, the top of the tall one. Two
// seconds that loop.
//
//   bun run corte render examples/rollo/reel/Hero.ts --output examples/rollo/out/reel/hero.mp4
//   bun run corte render examples/rollo/reel/tall/Hero.ts --output examples/rollo/out/tall/hero.mp4

/** Where Clac stands, and how tall: the right third of the wide stage, the foot of the tall one. */
export const heroClac = (f: Format) =>
  per(f, { wide: { x: 990, tall: 560, ground: f.floor }, tall: { x: 540, tall: 600, ground: f.front + 40 } })

export const hero = (f: Format) => {
  const clac = heroClac(f)
  const Waiting = Video.view({
    name: "Waiting",
    reads: { time: Video.Time },
    view: (h) => {
      const now = h.reads.time
      // A breath a second: it rises on the in-breath and settles, so the loop meets itself.
      const t = onTwos(now) / fps
      const breath = Math.sin(Math.PI * t) ** 2
      return Printed(
        h,
        f,
        now,
        Picture(h).children(
          Stage(h, f, false),
          Boards(h, f, 1),
          Curtains(h, f, 1, 0),
          Spotlight(h, f, clac.x, 0.7, 260, clac.ground),
          Shadow(h, f, clac.x, 170, clac.ground + 4),
          Crowned(h, "clac-idle", clac.x, clac.ground, clac.tall, 1 - 0.022 * breath),
          Dust(h, f, now.frame),
        ),
      )
    },
  })
  return Film.composition({
    video: { width: f.width, height: f.height, fps },
    assets: { fonts: [font.sign], images: keyAssets, sources: [Print] },
    timeline: () => Film.shot(Waiting, cues([]), { length: "2 seconds" }),
  })
}

export default hero(wide).pipe(Composition.entry)
