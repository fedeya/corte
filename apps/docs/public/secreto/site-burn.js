// The film jams in the gate and the lamp burns through it, on the real page, over the cartoon: the
// frame slips and sticks, a hole opens where the moth was, white light through it, then the film is
// rethreaded and runs on, with the hole left in it. Heard as the projector chattering to a stop,
// the film crackling, and the gate starting up again.

import { context as openAudio, out as audioOut } from "./site-sound.js"

/** Plays the jam and the burn, made with Web Audio; call it inside the click. */
const sound = () => {
  const audio = openAudio()
  if (!audio) return
  const now = audio.currentTime + 0.02
  const master = audio.createGain()
  master.gain.value = 1.1
  master.connect(audioOut())
  const noise = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate)
  const data = noise.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  const burst = (at, length, gain, frequency, q = 1.2) => {
    const source = audio.createBufferSource()
    source.buffer = noise
    const filter = audio.createBiquadFilter()
    filter.type = "bandpass"
    filter.frequency.value = frequency
    filter.Q.value = q
    const env = audio.createGain()
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(gain, at + 0.002)
    env.gain.exponentialRampToValueAtTime(0.0001, at + length)
    source.connect(filter).connect(env).connect(master)
    source.start(at, Math.random() * 1.5, length + 0.05)
  }
  // The gate chattering, slowing to a stop: a click a frame, frames getting longer.
  let at = now
  let gap = 1 / 24
  while (at < now + 0.5) {
    burst(at, 0.018, 0.9, 1800 + Math.random() * 600, 3)
    at += gap
    gap *= 1.12
  }
  // The motor groaning down.
  const motor = audio.createOscillator()
  motor.type = "sawtooth"
  motor.frequency.setValueAtTime(96, now)
  motor.frequency.exponentialRampToValueAtTime(28, now + 0.55)
  const low = audio.createBiquadFilter()
  low.type = "lowpass"
  low.frequency.value = 420
  const motorGain = audio.createGain()
  motorGain.gain.setValueAtTime(0.25, now)
  motorGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.6)
  motor.connect(low).connect(motorGain).connect(master)
  motor.start(now)
  motor.stop(now + 0.65)
  // The clunk as it sticks.
  const clunk = audio.createOscillator()
  clunk.frequency.setValueAtTime(110, now + 0.48)
  clunk.frequency.exponentialRampToValueAtTime(45, now + 0.7)
  const clunkGain = audio.createGain()
  clunkGain.gain.setValueAtTime(0, now + 0.48)
  clunkGain.gain.linearRampToValueAtTime(0.8, now + 0.485)
  clunkGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.75)
  clunk.connect(clunkGain).connect(master)
  clunk.start(now + 0.48)
  clunk.stop(now + 0.8)
  burst(now + 0.48, 0.12, 0.6, 400, 0.7)
  // The burn: a hiss swelling, and crackles.
  const hiss = audio.createBufferSource()
  hiss.buffer = noise
  hiss.loop = true
  const high = audio.createBiquadFilter()
  high.type = "highpass"
  high.frequency.value = 2400
  const hissGain = audio.createGain()
  hissGain.gain.setValueAtTime(0.0001, now + 0.5)
  hissGain.gain.exponentialRampToValueAtTime(0.3, now + 1.3)
  hissGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.9)
  hiss.connect(high).connect(hissGain).connect(master)
  hiss.start(now + 0.5)
  hiss.stop(now + 2)
  for (let i = 0; i < 50; i++) {
    const t = now + 0.55 + Math.pow(Math.random(), 0.7) * 1.1
    burst(t, 0.004 + Math.random() * 0.01, 0.3 + Math.random() * 0.7, 2500 + Math.random() * 4500, 2)
  }
  // The film rethreaded: the gate chattering back up to speed.
  at = now + 1.7
  gap = 1 / 6
  while (at < now + 2.6) {
    burst(at, 0.016, 0.6, 1900 + Math.random() * 500, 3)
    at += gap
    gap = Math.max(1 / 24, gap * 0.8)
  }
}

/** A hole's edge: wobbly, never a circle. */
const edgeOf = (seed = Math.random() * 1e9) => {
  // Seeded, so the hole left in the film keeps its shape from page to page.
  let s = Math.floor(seed) % 2_147_483_647 || 1
  const random = () => (s = (s * 16_807) % 2_147_483_647) / 2_147_483_647
  const waves = Array.from({ length: 6 }, (_, k) => ({
    k: 3 + k * 2 + Math.floor(random() * 2),
    a: 0.05 + (random() * 0.09) / (k + 1),
    p: random() * Math.PI * 2,
  }))
  return (angle) => 1 + waves.reduce((sum, w) => sum + w.a * Math.sin(w.k * angle + w.p), 0)
}

const trace = (context, hole, radius) => {
  context.beginPath()
  for (let i = 0; i <= 72; i++) {
    const angle = (i / 72) * Math.PI * 2
    const r = radius * hole.edge(angle)
    const x = hole.x + Math.cos(angle) * r
    const y = hole.y + Math.sin(angle) * r
    if (i === 0) context.moveTo(x, y)
    else context.lineTo(x, y)
  }
  context.closePath()
}

/** Draws a burned hole of radius `r` at the hole's centre: scorch, a hot rim, the lamp through it. */
const drawHole = (context, hole, r, { hot = 1 } = {}) => {
  const scorch = context.createRadialGradient(hole.x, hole.y, r * 0.8, hole.x, hole.y, r * 1.6 + 10)
  scorch.addColorStop(0, "rgba(46,22,6,0.95)")
  scorch.addColorStop(0.5, "rgba(90,48,14,0.55)")
  scorch.addColorStop(1, "rgba(120,70,20,0)")
  context.fillStyle = scorch
  trace(context, hole, r * 1.6 + 10)
  context.fill()
  context.save()
  context.shadowColor = `rgba(255,140,30,${0.9 * hot})`
  context.shadowBlur = 16 * hot
  context.fillStyle = hot > 0.5 ? "#ff9a2e" : "#3a1d08"
  trace(context, hole, r + 4)
  context.fill()
  context.restore()
  context.fillStyle = hot > 0.5 ? "#ffe7a8" : "#a8763c"
  trace(context, hole, r + 1.5)
  context.fill()
  context.fillStyle = "#fffdf4"
  trace(context, hole, r)
  context.fill()
}

/**
 * The hole the burn left, drawn into `canvas` (sized to the film's screen, in CSS pixels `width` ×
 * `height`): at `hole.x`, `hole.y` (fractions of the screen), `hole.r` a fraction of its shorter side.
 */
export const paintHole = (canvas, width, height, hole, flicker = 1) => {
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
  }
  const context = canvas.getContext("2d")
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.clearRect(0, 0, width, height)
  const shape = { x: hole.x * width, y: hole.y * height, edge: edgeOf(hole.seed) }
  context.globalAlpha = flicker
  drawHole(context, shape, hole.r * Math.min(width, height), { hot: 0.2 })
  context.globalAlpha = 1
}

/**
 * Burns `film` (the cartoon's canvas, drawn object-fit: cover) where it shows on the screen, `box`
 * in viewport pixels, from `from`, the point the moth was at. Resolves, once the film runs again,
 * with the hole it left: its centre as fractions of `box`, its radius as a fraction of the shorter
 * side, and the seed of its edge.
 */
export const burn = ({ film, box, from }) =>
  new Promise((resolve) => {
    try {
      sound()
    } catch {
      // No sound (no Web Audio, or it's blocked): the film burns silent.
    }
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const canvas = document.createElement("canvas")
    canvas.className = "secreto-burn"
    canvas.width = Math.round(box.width * ratio)
    canvas.height = Math.round(box.height * ratio)
    canvas.style.cssText = `position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;z-index:2147483000;pointer-events:auto;`
    // The screen's own rounded corners, where the picture is clipped by them.
    for (let at = film.parentElement; at && at !== document.body; at = at.parentElement) {
      const style = getComputedStyle(at)
      if (style.overflow !== "visible" && style.borderRadius !== "0px") {
        canvas.style.borderRadius = style.borderRadius
        break
      }
    }
    document.body.append(canvas)
    const context = canvas.getContext("2d")
    context.scale(ratio, ratio)

    // The frame as it was, taken from the film's canvas the way the page shows it (cover).
    const still = document.createElement("canvas")
    still.width = canvas.width
    still.height = canvas.height
    const stillContext = still.getContext("2d")
    stillContext.scale(ratio, ratio)
    const shown = film.getBoundingClientRect()
    const width = film.videoWidth || film.width
    const height = film.videoHeight || film.height
    const scale = Math.max(shown.width / width, shown.height / height)
    const left = shown.left + (shown.width - width * scale) / 2 - box.left
    const top = shown.top + (shown.height - height * scale) / 2 - box.top
    try {
      stillContext.drawImage(film, left, top, width * scale, height * scale)
    } catch {
      stillContext.fillStyle = "#141311"
      stillContext.fillRect(0, 0, box.width, box.height)
    }

    // Hold the page where it is while it burns.
    const hold = (event) => event.preventDefault()
    window.addEventListener("wheel", hold, { passive: false })
    window.addEventListener("touchmove", hold, { passive: false })
    const overflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = "hidden"
    const release = () => {
      window.removeEventListener("wheel", hold)
      window.removeEventListener("touchmove", hold)
      document.documentElement.style.overflow = overflow
    }

    const short = Math.min(box.width, box.height)
    const seed = Math.floor(Math.random() * 1e9)
    const hole = { x: from.x - box.left, y: from.y - box.top, edge: edgeOf(seed) }
    const widest = short * 0.085
    const begun = performance.now()
    const frame = (time) => {
      const t = (time - begun) / 1000
      context.clearRect(0, 0, box.width, box.height)
      // The jam: the frame slips in the gate, a bar of black between frames, then sticks, shaking.
      // Rethreaded, after: it slips back into the gate.
      const slip =
        t < 0.45
          ? ((t * 9) % 1) * box.height * 0.18
          : t < 1.6
            ? box.height * 0.04 + Math.sin(t * 90) * 1.5
            : box.height * 0.04 * Math.max(0, 1 - (t - 1.6) / 0.25)
      context.drawImage(still, 0, slip - box.height, box.width, box.height)
      context.drawImage(still, 0, slip, box.width, box.height)
      context.fillStyle = "#0b0a09"
      context.fillRect(0, slip - 6, box.width, 8)
      context.fillStyle = `rgba(255,250,235,${t < 0.45 ? 0.08 + Math.random() * 0.12 : 0.04})`
      context.fillRect(0, 0, box.width, box.height)
      // The burn, from the moth, as far as it goes before the lamp is shut.
      const r = t < 0.5 ? 0 : Math.min(widest, Math.pow(t - 0.5, 1.4) * short * 0.12)
      if (r > 0) drawHole(context, { ...hole, y: hole.y + slip }, r, { hot: t < 1.5 ? 1 : 0.6 })
      // Then the film runs on under it: this layer fades, and the hole is left to the page.
      canvas.style.opacity = String(t < 1.85 ? 1 : Math.max(0, 1 - (t - 1.85) / 0.4))
      if (t < 2.25) return requestAnimationFrame(frame)
      canvas.remove()
      release()
      resolve({ x: hole.x / box.width, y: hole.y / box.height, r: widest / short, seed })
    }
    requestAnimationFrame(frame)
  })
