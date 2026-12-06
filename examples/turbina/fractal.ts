import { Animation, Cut, Video } from "corte"
import { beatNow, filmTime, frameSize, pulse, Vignette } from "./look.ts"
import { Fractal as Mandelbrot } from "./shaders.ts"

// Inside her own spots: the Mandelbrot set, from all of it down into the seahorse valley, a
// million times closer over the shot, its bands turning with the beat.

const target = { x: -0.7436438870371587, y: 0.13182590420531198 }
const start = { x: -0.62, y: 0, height: 2.7 }
const end = 2.7e-6

export const Fractal = Video.view({
  name: "Fractal",
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h) => {
    const now = h.reads.time
    const { frame } = now
    const beat = beatNow(h.reads.cut, now)
    const kick = pulse(h.reads.cut, now, 6)
    const through = frame / now.durationInFrames
    const t = Animation.Easing.easeIn(Math.min(1, through)) * 0.35 + through * 0.65
    const height = start.height * (end / start.height) ** t
    // The target stays put as everything round it falls away.
    const share = height / start.height
    const x = target.x + (start.x - target.x) * share
    const y = target.y + (start.y - target.y) * share
    const iterations = 90 + 75 * Math.log10(start.height / height)
    const phase = filmTime(now) * 1.25 + 0.25 * beat.index
    return h.group(
      h.pixels.source(Mandelbrot.with({ x, y, height, phase, iterations, angle: frame / 90 })).geometry(frameSize),
      h.rect.style({ fill: "#FFFFFF", opacity: 0.18 * kick }).geometry(frameSize),
      Vignette(h, 0.55),
    )
  },
})
