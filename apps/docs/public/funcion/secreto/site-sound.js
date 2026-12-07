// The pokes' sounds, made with Web Audio: a cartoon's squeaks, boings and stings. Each plays only
// from a tap (the tap is the gesture a browser asks for before any sound).

let audio
let master
let noise

const open = () => {
  if (audio) {
    if (audio.state !== "running") void audio.resume().catch(() => undefined)
    return audio
  }
  const Context = window.AudioContext ?? window.webkitAudioContext
  if (!Context) return undefined
  audio = new Context()
  void audio.resume().catch(() => undefined)
  const limiter = audio.createDynamicsCompressor()
  limiter.threshold.value = -8
  limiter.connect(audio.destination)
  master = audio.createGain()
  master.gain.value = 0.5
  master.connect(limiter)
  noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate)
  const data = noise.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  return audio
}

/** The context, opened from a tap, for site-burn.js to play on. */
export const context = () => open()
export const out = () => (open(), master)

const tone = (type, from, to, at, length, gain) => {
  const a = open()
  if (!a) return
  const t = a.currentTime + at
  const osc = a.createOscillator()
  osc.type = type
  osc.frequency.setValueAtTime(from, t)
  osc.frequency.exponentialRampToValueAtTime(to, t + length)
  const env = a.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.exponentialRampToValueAtTime(gain, t + 0.008)
  env.gain.exponentialRampToValueAtTime(0.0001, t + length)
  osc.connect(env).connect(master)
  osc.start(t)
  osc.stop(t + length + 0.02)
}

const hiss = (at, length, gain, frequency, q = 1, type = "bandpass") => {
  const a = open()
  if (!a) return
  const t = a.currentTime + at
  const source = a.createBufferSource()
  source.buffer = noise
  source.loop = true
  const filter = a.createBiquadFilter()
  filter.type = type
  filter.frequency.value = frequency
  filter.Q.value = q
  const env = a.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.exponentialRampToValueAtTime(gain, t + 0.01)
  env.gain.exponentialRampToValueAtTime(0.0001, t + length)
  source.connect(filter).connect(env).connect(master)
  source.start(t)
  source.stop(t + length + 0.02)
}

/** A rubber squeak, higher with each tap. */
export const squeak = (tap = 1) => {
  const base = 700 + tap * 220
  tone("sine", base, base * 1.6, 0, 0.09, 0.35)
  tone("sine", base * 1.5, base * 1.1, 0.08, 0.1, 0.25)
}

/** A flinch: a short boing, wider with each tap. */
export const boing = (tap = 1) => {
  tone("triangle", 240 + tap * 40, 120, 0, 0.18 + tap * 0.06, 0.4)
  tone("sine", 480 + tap * 80, 300, 0.01, 0.12, 0.15)
}

/** A knock on wood. */
export const knock = (tap = 1) => {
  tone("sine", 190 + tap * 30, 120, 0, 0.09, 0.6)
  hiss(0, 0.04, 0.3, 1800, 2)
}

/** Eyes opening: a slide whistle up. */
export const whistleUp = () => tone("sine", 500, 1500, 0, 0.35, 0.3)

/** Clac's other face: a low stab and a minor chord under it. */
export const sting = () => {
  tone("sawtooth", 110, 55, 0, 0.9, 0.3)
  for (const f of [220, 261.6, 311.1]) tone("triangle", f, f * 0.97, 0.02, 1.1, 0.12)
  hiss(0, 0.3, 0.25, 600, 0.8)
}

/** A jump out of the picture: a boing up and a whistle down. */
export const leap = () => {
  tone("square", 180, 720, 0, 0.22, 0.12)
  tone("sine", 1400, 300, 0.25, 0.6, 0.25)
}

/** A pen scratching a word out, twice. */
export const scratch = () => {
  hiss(0, 0.16, 0.35, 3500, 3)
  hiss(0.2, 0.18, 0.35, 3000, 3)
  hiss(0.55, 0.35, 0.18, 2500, 2)
}

/** Links falling: a slide whistle down, a clatter as they land. */
export const fall = (count = 4) => {
  tone("sine", 1300, 220, 0, 0.8, 0.25)
  for (let i = 0; i < count; i++) {
    tone("triangle", 300 + Math.random() * 300, 140, 0.8 + i * 0.07, 0.07, 0.3)
    hiss(0.8 + i * 0.07, 0.05, 0.25, 2200, 1.5)
  }
}

/** The house lights going down: a low hum dying away. */
export const lightsDown = () => {
  tone("sawtooth", 120, 40, 0, 1.6, 0.12)
  hiss(0, 1.4, 0.08, 300, 0.7, "lowpass")
}
