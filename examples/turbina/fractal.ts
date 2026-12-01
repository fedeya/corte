import { Animation, type Video } from "corte"
import { frameBox, vignette } from "./look.ts"
import { beatAt, pulse, shots } from "./score.ts"
import { Fractal } from "./shaders.ts"

// Inside her own spots: the Mandelbrot set, from all of it down into the seahorse valley, a
// million times closer in eight seconds, its bands turning with the beat.

const target = { x: -0.743643887037158704752191506114774, y: 0.131825904205311970493132056385139 }
const start = { x: -0.62, y: 0, height: 2.7 }
const end = 2.7e-6

export const fractalView = (h: Video.H, frame: number, resolution = 1): Video.Content => {
  const global = shots.fractal.from + frame
  const beat = beatAt(global)
  const kick = pulse(global, 6)
  const t = Animation.Easing.easeIn(Math.min(1, frame / 240)) * 0.35 + (frame / 240) * 0.65
  const height = start.height * (end / start.height) ** t
  // The target stays put as everything round it falls away.
  const share = height / start.height
  const x = target.x + (start.x - target.x) * share
  const y = target.y + (start.y - target.y) * share
  const iterations = 90 + 75 * Math.log10(start.height / height)
  return h.group(
    h.pixels.source(Fractal.with({
      x, y, height,
      phase: global / 24 + 0.25 * beat.index,
      iterations,
      angle: frame / 90,
    }))
      .geometry(frameBox)
      .style({ resolution }),
    h.rect.geometry(frameBox).style({ fill: "#FFFFFF", opacity: 0.18 * kick }),
    vignette(h, 0.55),
  )
}

export const fractal = (h: Video.H, frame: number): Video.Content => fractalView(h, frame)
