// The finale's sound: the cartoon's foley (in finale/sound), the home's band, its other face and the
// projector (the home's own files, in /rollo), and the cuts themselves, synthesized (a snip is two
// bursts of filtered noise and a blade's ping). Nothing plays until `unlock()` runs inside a click:
// browsers hold sound back until a gesture.

const base = new URL("./finale/sound/", import.meta.url)
const home = new URL("/rollo/", import.meta.url)

const files = [
  "clap",
  "tock",
  "slide-down",
  "slide-up",
  "thud",
  "crash",
  "chuckle-1",
  "sparkle",
  "swell",
  "bell",
  "roll",
  "two-bits",
  "clac-band",
  "clac-dark",
  "clatter",
]
/** The sounds the home already serves. */
const homes = new Set(["clac-band", "clac-dark", "clatter"])

/** @type {AudioContext | undefined} */
let ctx
/** @type {GainNode} */
let master
const buffers = {}
const reversed = {}
const raw = {}
let noise

/** Fetches every sound now, so that the first click has them to decode. */
export const prefetch = () => {
  for (const name of files) {
    raw[name] ??= fetch(new URL(`${name}.mp3`, homes.has(name) ? home : base))
      .then((r) => r.arrayBuffer())
      .catch(() => new ArrayBuffer(0))
  }
}

export const unlocked = () => ctx !== undefined && ctx.state === "running"

/** Starts the audio; call it inside a gesture. Resolves once every sound is decoded (or failed). */
export const unlock = () => {
  if (ctx) {
    if (ctx.state === "suspended") void ctx.resume()
    return ready
  }
  const Context = window.AudioContext ?? window.webkitAudioContext
  if (!Context) return Promise.resolve()
  ctx = new Context()
  master = ctx.createGain()
  master.gain.value = 0.85
  master.connect(ctx.destination)
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
  const data = noise.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  prefetch()
  ready = Promise.all(
    files.map((name) =>
      raw[name]
        .then((bytes) => (bytes.byteLength ? ctx.decodeAudioData(bytes.slice(0)) : undefined))
        .then((buffer) => {
          if (buffer) buffers[name] = buffer
        })
        .catch(() => {}),
    ),
  )
  return ready
}
let ready = Promise.resolve()

const reverse = (buffer) => {
  const out = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate)
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const from = buffer.getChannelData(c)
    const to = out.getChannelData(c)
    for (let i = 0; i < from.length; i++) to[i] = from[from.length - 1 - i]
  }
  return out
}

/** Plays a sound file by name. */
export const play = (name, { gain = 1, rate = 1, offset = 0, duration, backwards = false, when = 0 } = {}) => {
  if (!ctx) return undefined
  let buffer = buffers[name]
  if (!buffer) return undefined
  if (backwards) buffer = reversed[name] ??= reverse(buffer)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.playbackRate.value = rate
  const g = ctx.createGain()
  g.gain.value = gain
  source.connect(g).connect(master)
  source.start(ctx.currentTime + when, offset, duration)
  return { source, gain: g }
}

/** A sound looped under the scene, until its `stop()`. */
export const loop = (name, { gain = 0.2, rate = 1 } = {}) => {
  if (!ctx || !buffers[name]) return { stop: () => {}, level: () => {} }
  const source = ctx.createBufferSource()
  source.buffer = buffers[name]
  source.loop = true
  source.playbackRate.value = rate
  const g = ctx.createGain()
  g.gain.setValueAtTime(0, ctx.currentTime)
  g.gain.linearRampToValueAtTime(gain, ctx.currentTime + 0.6)
  source.connect(g).connect(master)
  source.start()
  return {
    level: (to, seconds = 0.4) => g.gain.setTargetAtTime(to, ctx.currentTime, seconds / 3),
    stop: (seconds = 0.5) => {
      g.gain.setTargetAtTime(0, ctx.currentTime, seconds / 3)
      source.stop(ctx.currentTime + seconds + 0.1)
    },
  }
}

const burst = (t, { gain, decay, type = "bandpass", freq = 3000, q = 1, attack = 0.001 }) => {
  const src = ctx.createBufferSource()
  src.buffer = noise
  const filter = ctx.createBiquadFilter()
  filter.type = type
  filter.frequency.value = freq
  filter.Q.value = q
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(gain, t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
  src.connect(filter).connect(g).connect(master)
  src.start(t, Math.random() * 0.5, attack + decay + 0.05)
}

const ping = (t, freq, gain, decay, type = "triangle") => {
  const o = ctx.createOscillator()
  o.type = type
  o.frequency.value = freq
  const g = ctx.createGain()
  g.gain.setValueAtTime(gain, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay)
  o.connect(g).connect(master)
  o.start(t)
  o.stop(t + decay + 0.02)
}

/** One snip of a pair of scissors: the blades closing, then the click where they meet. */
export const snip = (pitch = 1, gain = 1) => {
  if (!ctx) return
  const t = ctx.currentTime
  burst(t, { gain: 0.35 * gain, decay: 0.03, freq: 4200 * pitch, q: 1.6 })
  burst(t + 0.032, { gain: 0.7 * gain, decay: 0.045, freq: 3000 * pitch, q: 1.2 })
  ping(t + 0.034, 2650 * pitch, 0.05 * gain, 0.07)
  ping(t + 0.034, 4100 * pitch, 0.03 * gain, 0.05)
}

/** The projector's claw pulling one frame down. */
export const tick = (gain = 1) => {
  if (!ctx) return
  const t = ctx.currentTime
  burst(t, { gain: 0.22 * gain, decay: 0.012, type: "highpass", freq: 2500 })
  ping(t, 70, 0.18 * gain, 0.03, "sine")
}

/** A letter typed into a speech bubble. */
export const blip = (gain = 1) => {
  if (!ctx) return
  const t = ctx.currentTime
  const o = ctx.createOscillator()
  o.type = "square"
  o.frequency.value = 330 + Math.random() * 140
  const f = ctx.createBiquadFilter()
  f.type = "lowpass"
  f.frequency.value = 1400
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.025 * gain, t)
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04)
  o.connect(f).connect(g).connect(master)
  o.start(t)
  o.stop(t + 0.05)
}

/** Paper fluttering down, for `seconds`. */
export const flutter = (seconds, gain = 1) => {
  if (!ctx) return
  const t = ctx.currentTime
  const src = ctx.createBufferSource()
  src.buffer = noise
  src.loop = true
  const f = ctx.createBiquadFilter()
  f.type = "bandpass"
  f.frequency.value = 900
  f.Q.value = 0.8
  const g = ctx.createGain()
  g.gain.value = 0
  const lfo = ctx.createOscillator()
  lfo.frequency.value = 11 + Math.random() * 6
  const depth = ctx.createGain()
  depth.gain.value = 0.05 * gain
  lfo.connect(depth).connect(g.gain)
  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.exponentialRampToValueAtTime(1, t + 0.08)
  env.gain.setValueAtTime(1, t + seconds * 0.7)
  env.gain.exponentialRampToValueAtTime(0.0001, t + seconds)
  src.connect(f).connect(g).connect(env).connect(master)
  src.start(t)
  lfo.start(t)
  src.stop(t + seconds + 0.05)
  lfo.stop(t + seconds + 0.05)
}

/** A scrap landing on the pile: a paper slap, heavier for bigger pieces. */
export const land = (weight = 0.5) => {
  if (!ctx) return
  const t = ctx.currentTime
  burst(t, { gain: 0.25 + weight * 0.4, decay: 0.07 + weight * 0.08, type: "lowpass", freq: 500 + (1 - weight) * 900 })
  if (weight > 0.6) play("thud", { gain: 0.35 * weight })
}

/** Splicing tape: a short rip, then the press. */
export const tape = () => {
  if (!ctx) return
  const t = ctx.currentTime
  burst(t, { gain: 0.18, decay: 0.16, type: "highpass", freq: 1800, attack: 0.08 })
  burst(t + 0.25, { gain: 0.3, decay: 0.05, type: "lowpass", freq: 700 })
}

/** A low drone that swells: the room going wrong. */
export const dread = (seconds = 3, gain = 0.12) => {
  if (!ctx) return
  const t = ctx.currentTime
  for (const [f, type] of [
    [55, "sawtooth"],
    [58.3, "sawtooth"],
    [110.7, "triangle"],
  ]) {
    const o = ctx.createOscillator()
    o.type = type
    o.frequency.value = f
    const lp = ctx.createBiquadFilter()
    lp.type = "lowpass"
    lp.frequency.setValueAtTime(180, t)
    lp.frequency.linearRampToValueAtTime(520, t + seconds)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(gain, t + seconds * 0.8)
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds + 0.4)
    o.connect(lp).connect(g).connect(master)
    o.start(t)
    o.stop(t + seconds + 0.5)
  }
}

/** The band and its other face, in sync: `dark(1)` lets the other one through. */
let bandNodes
export const band = ({ gain = 0.6, at = 0, dark = 0 } = {}) => {
  if (!ctx || !buffers["clac-band"] || !buffers["clac-dark"]) return undefined
  if (bandNodes) return bandNodes
  const t = ctx.currentTime + 0.05
  const make = (name) => {
    const src = ctx.createBufferSource()
    src.buffer = buffers[name]
    src.loop = true
    src.loopStart = 0.5
    src.loopEnd = 32.5
    const g = ctx.createGain()
    g.gain.value = 0
    src.connect(g).connect(master)
    src.start(t, 0.5 + at)
    return { src, g }
  }
  const out = make("clac-band")
  const shadow = make("clac-dark")
  out.g.gain.setValueAtTime(0, t)
  out.g.gain.linearRampToValueAtTime(gain * (1 - dark), t + 0.6)
  shadow.g.gain.setValueAtTime(0, t)
  shadow.g.gain.linearRampToValueAtTime(gain * dark, t + 0.6)
  bandNodes = {
    dark: (amount, seconds = 0.06) => {
      const now = ctx.currentTime
      out.g.gain.setTargetAtTime(gain * (1 - amount), now, seconds)
      shadow.g.gain.setTargetAtTime(gain * amount, now, seconds)
    },
    level: (to, seconds = 0.5) => {
      gain = to
      const now = ctx.currentTime
      out.g.gain.setTargetAtTime(to, now, seconds / 3)
      shadow.g.gain.setTargetAtTime(0, now, seconds / 3)
    },
    stop: (seconds = 0.6) => {
      const now = ctx.currentTime
      out.g.gain.setTargetAtTime(0, now, seconds / 3)
      shadow.g.gain.setTargetAtTime(0, now, seconds / 3)
      out.src.stop(now + seconds + 0.1)
      shadow.src.stop(now + seconds + 0.1)
      bandNodes = undefined
    },
  }
  return bandNodes
}

/** A short burst of the band's dark face, for when Clac's own face slips. */
export const sting = (seconds = 0.35) => {
  play("clac-dark", { gain: 0.9, offset: 8.5 + Math.random() * 12, duration: seconds })
  if (ctx) ping(ctx.currentTime, 55, 0.12, seconds + 0.3, "sawtooth")
}
