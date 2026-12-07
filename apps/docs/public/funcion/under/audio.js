// The terminal's sound: one AudioContext, made on arrival and let out by the first key or tap (a
// browser starts a page's sound only after one). Two recorded sounds and the band; the keys and the
// drop under the dark face are synthesized.

const files = { can: "/funcion/under/can.mp3", chuckle: "/funcion/under/chuckle-2.mp3", band: "/rollo/clac-band.mp3" }
/** Each recorded sound's level, so they sit together. */
const levels = { can: 1.6, chuckle: 0.7, band: 0.5 }

let ctx = null
let master = null
const buffers = new Map()

/** Makes the context and starts decoding; the first key or tap lets it play. */
export const start = () => {
  if (ctx) return
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return
  ctx = new AC()
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -10
  comp.ratio.value = 4
  master = ctx.createGain()
  master.gain.value = 0.9
  master.connect(comp).connect(ctx.destination)
  for (const [name, url] of Object.entries(files)) {
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((data) => data && ctx.decodeAudioData(data))
      .then((buffer) => buffer && buffers.set(name, buffer))
      .catch(() => {})
  }
  const wake = () => void ctx.resume()
  addEventListener("pointerdown", wake, { capture: true })
  addEventListener("keydown", wake, { capture: true })
}

export const now = () => (ctx ? ctx.currentTime : 0)

/** Plays a recorded sound; its source, or null when it isn't there (yet). */
export const play = (name, { gain = 1, loop = false } = {}) => {
  const buffer = ctx && buffers.get(name)
  if (!buffer) return null
  const src = ctx.createBufferSource()
  src.buffer = buffer
  src.loop = loop
  const g = ctx.createGain()
  g.gain.value = gain * (levels[name] ?? 1)
  src.connect(g).connect(master)
  src.start()
  src.gainNode = g
  return src
}

/** Waits for a sound to be decoded, up to a time. */
export const whenReady = (name, ms = 4000) =>
  new Promise((resolve) => {
    const t0 = performance.now()
    const check = () => {
      if (buffers.has(name) || performance.now() - t0 > ms) resolve(buffers.has(name))
      else setTimeout(check, 60)
    }
    check()
  })

let noise = null
/** A burst of filtered noise with an envelope. */
const burst = ({ type = "bandpass", freq = 2000, q = 1, attack = 0.002, decay = 0.1, gain = 0.5 }) => {
  if (!ctx) return
  if (!noise) {
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const data = noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  }
  const t = ctx.currentTime
  const src = ctx.createBufferSource()
  src.buffer = noise
  const f = ctx.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(gain, t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
  src.connect(f).connect(g).connect(master)
  src.start(t, Math.random())
  src.stop(t + attack + decay + 0.05)
}

export const sfx = {
  key() {
    burst({ freq: 3500 + Math.random() * 1500, q: 3, decay: 0.012, gain: 0.08 })
  },
  /** Under the dark face: a drop in the floor. */
  boom() {
    if (!ctx) return
    const t = ctx.currentTime
    const o = ctx.createOscillator()
    o.frequency.setValueAtTime(60, t)
    o.frequency.exponentialRampToValueAtTime(28, t + 1.2)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.6, t + 0.003)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2)
    o.connect(g).connect(master)
    o.start(t)
    o.stop(t + 1.3)
    burst({ type: "lowpass", freq: 200, attack: 0.01, decay: 0.8, gain: 0.3 })
  },
}

/** The dark under the page: only a hum, low. */
export const hum = () => {
  if (!ctx) return
  const o = ctx.createOscillator()
  o.frequency.value = 41
  const g = ctx.createGain()
  g.gain.value = 0.0001
  g.gain.setTargetAtTime(0.12, ctx.currentTime, 1.5)
  o.connect(g).connect(master)
  o.start()
}
