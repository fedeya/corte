// The projector: the reel, made with corte, turned by the reader's scroll.
//
// One rule: where the page is, the film is. Each pixel of scroll moves the film on, and scrolling
// back turns it back; when the reader stops, the picture holds. The band plays on a clock of its
// own and never follows the scroll. The films' sounds do: each one plays as the reel passes the
// second it starts at, going forward, so a gag is heard when it is seen. Turning the reel is heard
// as the projector's clatter, as fast as the reader turns it.

import styles from "./cinema.module.css"

/** One film of the reel, as `examples/rollo/scripts/cues.ts` lists it: its length, and the seconds its sounds start at. */
export interface Part {
  readonly name: string
  readonly seconds: number
  readonly cues: ReadonlyArray<number>
}

/** A stretch of the reel, in seconds of one of its films. */
export interface Stretch {
  readonly part: number
  readonly from: number
  readonly to: number
}

/** How far the page scrolls for a second of film. */
export const pixelsPerSecond = 480
const fps = 24

/** What the projector tells the page. */
export interface Showing {
  /** The film the reel is in. */
  readonly part: number
  /** Whether the reel is on its last card, where the page asks the reader in. */
  readonly end: boolean
  /** Whether the reader has turned the reel yet. */
  readonly turned: boolean
  /** Whether the sound is actually playing: a browser waits for a click. */
  readonly heard: boolean
  /** Where the reel is, in seconds. */
  readonly second: number
}

export interface Projector {
  readonly sound: (on: boolean) => void
  /** Starts the sound from a click, a key or a touch, if the reader wants it. */
  readonly unlock: () => void
  /** Puts the reel where the page is; call it every frame with the scroll and its speed in pixels a second. */
  readonly tick: (scrolled: number, speed: number) => Showing
  readonly close: () => void
}

/**
 * Sounds closer than this run together, as one: a line typed (a key every sixteenth of a second), a
 * shout and its whistle, a clap and its thud. Anything further from the last is a sound of its own,
 * played as the scroll reaches it: the soprano a fifth of a second after the typing stops must start
 * when Clac opens its mouth, not with the typing.
 */
const together = 0.15
/** How long the reel takes to catch most of the way up with the page, in seconds. */
const glide = 0.14
/** A move longer than this, in seconds of film, is a jump. */
const leap = 3
/** The longest a sound plays once passed, in seconds. */
const longest = 4
/**
 * The mix. The effects come off the reel as corte mixed them, under where a band would be, so the
 * page lifts them (`lift`, 6 dB), and the band steps back while one plays (`duck`, 12 dB), as a
 * mixer rides a music bed under a line: each gag lands over the band, not in it. A limiter on the
 * whole keeps the lift from clipping. The band sits well under the gags (`band`, about 6 dB down;
 * its other face, `dark`, as loud), and lower still while the reader is away from the reel (`away`).
 */
const mix = { lift: 2, duck: 0.25, attack: 0.015, release: 0.25, band: 0.5, dark: 0.55, away: 0.14 } as const

/** The reel's length in seconds. */
export const lengthOf = (parts: ReadonlyArray<Part>) => parts.reduce((sum, part) => sum + part.seconds, 0)

/** A stretch the scroll slows down through, `by` times more pixels a second: a gag too quick to scroll past. */
export interface Slow extends Stretch {
  readonly by: number
}

/** The scroll track: how many pixels long it is, and the second of the reel each pixel is at. */
export interface Track {
  readonly pixels: number
  readonly secondAt: (scrolled: number) => number
  /** Where the page is when the reel is at `second` of film `part`. */
  readonly pixelAt: (part: number, second: number) => number
  /** Whether the reel is on the screen at this scroll: away from it, the band plays low. */
  readonly showing?: (scrolled: number) => boolean
}

export const trackOf = (parts: ReadonlyArray<Part>, slows: ReadonlyArray<Slow>, perSecond = pixelsPerSecond): Track => {
  const starts = parts.map((_, index) => lengthOf(parts.slice(0, index)))
  const total = lengthOf(parts)
  // The reel cut at every slow stretch's ends, each piece as many pixels a second as it is slowed.
  const cuts = [
    ...new Set([
      0,
      total,
      ...slows.flatMap(({ part, from, to }) => [(starts[part] ?? 0) + from, (starts[part] ?? 0) + to]),
    ]),
  ].sort((a, b) => a - b)
  const pieces = cuts.slice(1).map((to, index) => {
    const from = cuts[index] ?? 0
    const slow = slows.find((s) => (starts[s.part] ?? 0) + s.from <= from && to <= (starts[s.part] ?? 0) + s.to)
    return { from, to, rate: perSecond * (slow?.by ?? 1) }
  })
  const pixels = pieces.reduce((sum, piece) => sum + (piece.to - piece.from) * piece.rate, 0)
  return {
    pixels,
    pixelAt: (part, second) => {
      const at = (starts[part] ?? 0) + second
      return pieces.reduce((sum, piece) => sum + Math.max(0, Math.min(at, piece.to) - piece.from) * piece.rate, 0)
    },
    secondAt: (scrolled) => {
      let left = Math.max(0, scrolled)
      for (const piece of pieces) {
        const long = (piece.to - piece.from) * piece.rate
        if (left <= long) return piece.from + left / piece.rate
        left -= long
      }
      return total
    },
  }
}

/** What puts the reel's picture on the screen, at a second of the reel. */
export interface Picture {
  /** What the picture is drawn in, to put on whichever screen the reel is on. */
  readonly element: HTMLElement
  readonly show: (second: number) => void
  readonly close: () => void
}

/**
 * A window held upright, a phone's: narrower than seven to eight, the reel staged tall fills more of
 * it than the wide one does.
 */
export const upright = "(max-aspect-ratio: 7/8)"

/**
 * The picture `make` makes for whether `query` matches, made again on the screen it was on, at the
 * second it was at, when it stops or starts matching: the tall reel once a phone is turned upright.
 */
export const pictureFor = (query: MediaQueryList, make: (matches: boolean) => Picture): Picture => {
  let current = make(query.matches)
  let second = 0
  const changed = () => {
    const screen = current.element.parentElement
    current.close()
    current = make(query.matches)
    screen?.prepend(current.element)
    current.show(second)
  }
  query.addEventListener("change", changed)
  return {
    get element() {
      return current.element
    },
    show: (at) => {
      second = at
      current.show(at)
    },
    close: () => {
      query.removeEventListener("change", changed)
      current.close()
    },
  }
}

/**
 * The page's loops: the band and its other face (examples/rollo/scripts/band.ts) and the projector's
 * clatter (scripts/rollo-audio.ts), each an MP3 with `loopPad` seconds of its
 * own end before them and of their start after: the page loops the `length` seconds between, so
 * wherever the decoder's padding moves the seam by a few milliseconds, either side of it is the
 * loop's own sound and it never clicks.
 */
const loops = {
  band: { src: "/rollo/clac-band.mp3", length: 32 },
  dark: { src: "/rollo/clac-dark.mp3", length: 32 },
  clatter: { src: "/rollo/clatter.mp3", length: 1 },
}
const loopPad = 0.5

/**
 * The reel as stills, drawn on a canvas: heavier to load, but any frame is on the screen the moment
 * it is asked for. The stills load nearest first, ahead of the reel more than behind it, and only
 * so far: twenty seconds on and five back, so a reader at the stage downloads the cartoon's start
 * and not all of it. Frames that fall well out of reach are let go. Until a frame has come, the
 * nearest that has stands in.
 */
export const stillsPicture = (
  screen: HTMLElement,
  stills: {
    /** Where its stills are, each `0000.avif` on. */
    readonly folder: string
    readonly count: number
    readonly fps: number
    readonly width: number
    readonly height: number
  },
): Picture => {
  const canvas = document.createElement("canvas")
  canvas.width = stills.width
  canvas.height = stills.height
  canvas.className = styles.film
  canvas.setAttribute("aria-hidden", "true")
  screen.prepend(canvas)
  const context = canvas.getContext("2d")
  const images: Array<HTMLImageElement | undefined> = Array.from({ length: stills.count }, () => undefined)
  const loaded: Array<boolean> = Array.from({ length: stills.count }, () => false)
  let loading = 0
  let want = 0
  let drawn = -1
  let closed = false
  /**
   * How many frames on and back load ahead of the reader. At first only the reel's first seconds,
   * so the stage (the hero's still and its loop) loads before the cartoon does; all twenty once the
   * reader scrolls, or the page has been open a moment.
   */
  const reach = stills.fps * 20
  let ahead = stills.fps * 2
  const behind = stills.fps * 5
  const widen = () => {
    window.removeEventListener("scroll", widen)
    window.clearTimeout(waiting)
    ahead = reach
    pump()
  }
  window.addEventListener("scroll", widen, { passive: true })
  const waiting = window.setTimeout(widen, 3000)
  /** Past twice that, a loaded frame is let go: the browser's cache still has it if the reader comes back. */
  const release = () => {
    for (let index = 0; index < stills.count; index++) {
      if (images[index] !== undefined && (index > want + ahead * 2 || index < want - behind * 2)) {
        images[index] = undefined
        loaded[index] = false
      }
    }
  }

  const draw = () => {
    let index = -1
    for (let reach = 0; reach < stills.count && index < 0; reach++) {
      if (loaded[want - reach] === true) index = want - reach
      else if (loaded[want + reach] === true) index = want + reach
    }
    const image = images[index]
    if (index === drawn || image === undefined || context === null) return
    drawn = index
    context.drawImage(image, 0, 0, stills.width, stills.height)
  }
  const next = () => {
    for (let reach = 0; reach < (ahead + behind) * 2; reach++) {
      // Two ahead for each one behind: the reader is more likely going on than back.
      const index = reach % 3 === 2 ? want - Math.ceil(reach / 3) : want + reach - Math.floor(reach / 3)
      const inReach = index >= want - behind && index <= want + ahead
      if (inReach && index >= 0 && index < stills.count && images[index] === undefined) return index
    }
    return undefined
  }
  const pump = () => {
    while (!closed && loading < 6) {
      const index = next()
      if (index === undefined) return
      const image = new Image()
      image.decoding = "async"
      images[index] = image
      loading++
      image.src = `${stills.folder}/${String(index).padStart(4, "0")}.avif`
      // Decoded before it is drawn, so drawing it never waits on the decoder.
      void image
        .decode()
        .then(() => {
          // Unless it was let go while it loaded.
          if (images[index] !== image) return
          loaded[index] = true
          draw()
        })
        .catch(() => undefined)
        .finally(() => {
          loading--
          pump()
        })
    }
  }
  return {
    element: canvas,
    show: (second) => {
      const at = Math.max(0, Math.min(stills.count - 1, Math.floor(second * stills.fps)))
      if (at !== want) {
        want = at
        release()
      }
      pump()
      draw()
    },
    close: () => {
      closed = true
      window.removeEventListener("scroll", widen)
      window.clearTimeout(waiting)
      canvas.remove()
    },
  }
}

export const makeProjector = (
  parts: ReadonlyArray<Part>,
  options: {
    readonly darks: ReadonlyArray<Stretch>
    readonly silences: ReadonlyArray<Stretch>
    /** Where the last card starts. */
    readonly end: { readonly part: number; readonly from: number }
    readonly track: Track
    readonly picture: Picture
  },
): Projector => {
  const starts = parts.map((_, index) => lengthOf(parts.slice(0, index)))
  const total = lengthOf(parts)
  const onReel = (part: number, second: number) => (starts[part] ?? 0) + second
  const stretches = (list: ReadonlyArray<Stretch>) =>
    list.map(({ part, from, to }) => [onReel(part, from), onReel(part, to)] as const)
  const darks = stretches(options.darks)
  const silences = stretches(options.silences)
  const endFrom = onReel(options.end.part, options.end.from)

  // The sounds on the reel's clock, run together where they come close, each playing until the next.
  const times = parts.flatMap((part, index) => part.cues.map((cue) => onReel(index, cue)))
  const starting = times.filter((time, index) => index === 0 || time - (times[index - 1] ?? 0) >= together)
  const sounds = starting.map((at, index) => ({ at, until: Math.min(starting[index + 1] ?? total, at + longest) }))

  let wantSound = false
  let context: AudioContext | undefined
  let master: GainNode | undefined
  let band: GainNode | undefined
  let darkBand: GainNode | undefined
  /** Both faces of the band, ducked together under the effects. */
  let bed: GainNode | undefined
  let effects: GainNode | undefined
  let clatter: GainNode | undefined
  let clatterSource: AudioBufferSourceNode | undefined
  let bandStarted = false
  let playing: AudioBufferSourceNode | undefined
  const buffers = new Map<string, AudioBuffer>()
  const running = () => context !== undefined && context.state === "running"

  const load = (audio: AudioContext, name: string, src: string) =>
    fetch(src)
      .then((response) => response.arrayBuffer())
      .then((data) => audio.decodeAudioData(data))
      .then((buffer) => {
        buffers.set(name, buffer)
      })
      .catch(() => undefined)

  const open = () => {
    if (context !== undefined) return context
    const audio = new AudioContext({ latencyHint: "interactive" })
    const gain = (to: AudioNode, value: number) => {
      const node = audio.createGain()
      node.gain.value = value
      node.connect(to)
      return node
    }
    const limiter = audio.createDynamicsCompressor()
    limiter.threshold.value = -6
    limiter.knee.value = 4
    limiter.ratio.value = 12
    limiter.attack.value = 0.003
    limiter.release.value = 0.15
    limiter.connect(audio.destination)
    master = gain(limiter, 0)
    bed = gain(master, 1)
    band = gain(bed, mix.band)
    darkBand = gain(bed, 0)
    effects = gain(master, mix.lift)
    clatter = gain(master, 0)
    context = audio
    void Promise.all([
      load(audio, "band", loops.band.src),
      load(audio, "dark", loops.dark.src),
      load(audio, "clatter", loops.clatter.src),
      load(audio, "reel", "/rollo/reel/reel.mp3"),
    ])
    return audio
  }

  /** Plays a loop's middle round and round, from now: see `loops`. */
  const looping = (audio: AudioContext, buffer: AudioBuffer, length: number) => {
    const source = audio.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.loopStart = loopPad
    source.loopEnd = loopPad + length
    source.start(0, loopPad)
    return source
  }

  const startBand = (audio: AudioContext) => {
    const loop = buffers.get("band")
    const other = buffers.get("dark")
    const rattle = buffers.get("clatter")
    if (bandStarted || band === undefined || darkBand === undefined || clatter === undefined) return
    if (loop === undefined || other === undefined || rattle === undefined) return
    bandStarted = true
    // The theme and its other face start together and go round together, so the page can cross
    // from one to the other on any beat.
    looping(audio, loop, loops.band.length).connect(band)
    looping(audio, other, loops.dark.length).connect(darkBand)
    clatterSource = looping(audio, rattle, loops.clatter.length)
    clatterSource.connect(clatter)
  }

  /** The band as the reel is: its other face under Clac's, stopped dead on a cut. */
  let mood: "open" | "dark" | "silent" | "away" | undefined
  const setMood = (audio: AudioContext, at: number, away: boolean) => {
    const inside = (list: ReadonlyArray<readonly [number, number]>) => list.some(([from, to]) => at >= from && at < to)
    const next = away ? "away" : inside(silences) ? "silent" : inside(darks) ? "dark" : "open"
    if (next === mood || band === undefined || darkBand === undefined) return
    const was = mood
    mood = next
    const now = audio.currentTime
    // The cut to silence is a cut; the other face's music creeps in and out, never jumps.
    const time = next === "silent" ? 0.004 : next === "away" ? 0.4 : next === "dark" || was === "dark" ? 0.25 : 0.04
    band.gain.setTargetAtTime(next === "open" ? mix.band : next === "away" ? mix.away : 0, now, time)
    darkBand.gain.setTargetAtTime(next === "dark" ? mix.dark : 0, now, time)
  }

  /**
   * How long `sound` is heard, in seconds: up to its last moment above -40 dB, not to the next
   * sound, so the band comes back as a short gag ends.
   */
  const hearing = new Map<number, number>()
  const heard = (reel: AudioBuffer, sound: { readonly at: number; readonly until: number }) => {
    const known = hearing.get(sound.at)
    if (known !== undefined) return known
    const samples = reel.getChannelData(0)
    const from = Math.floor(sound.at * reel.sampleRate)
    let last = Math.min(samples.length, Math.floor(sound.until * reel.sampleRate)) - 1
    while (last > from && Math.abs(samples[last] ?? 0) < 0.01) last--
    const seconds = (last - from) / reel.sampleRate
    hearing.set(sound.at, seconds)
    return seconds
  }

  /** The sound the reel has just passed, going forward: the last of them, if it passed several. */
  const play = (audio: AudioContext, from: number, to: number) => {
    const reel = buffers.get("reel")
    if (reel === undefined || effects === undefined || to <= from || to - from > 2) return
    const passed = sounds.filter((sound) => sound.at > from && sound.at <= to)
    const sound = passed.at(-1)
    if (sound === undefined) return
    playing?.stop()
    const source = audio.createBufferSource()
    source.buffer = reel
    source.connect(effects)
    source.start(0, sound.at, sound.until - sound.at)
    playing = source
    if (bed !== undefined) {
      const now = audio.currentTime
      bed.gain.cancelScheduledValues(now)
      bed.gain.setTargetAtTime(mix.duck, now, mix.attack)
      bed.gain.setTargetAtTime(1, now + heard(reel, sound), mix.release)
    }
  }

  let at = 0
  let turned = false
  let last = performance.now()

  return {
    sound: (on) => {
      wantSound = on
      if (on) open()
      if (context !== undefined && master !== undefined) {
        master.gain.setTargetAtTime(on ? 1 : 0, context.currentTime, 0.06)
      }
    },
    unlock: () => {
      if (!wantSound) return
      const audio = open()
      if (audio.state !== "running") void audio.resume().catch(() => undefined)
    },
    tick: (scrolled, speed) => {
      // The reel chases the page rather than jumping with it: a wheel's notches become one glide,
      // caught up within a fraction of a second, and it holds where the page stops.
      const now = performance.now()
      const elapsed = Math.min(0.1, (now - last) / 1000)
      last = now
      const target = Math.min(total - 1 / fps, Math.max(0, options.track.secondAt(scrolled)))
      const gap = target - at
      // A jump, from a link or the scrollbar, cuts straight there: no glide through what it skipped.
      const next =
        Math.abs(gap) < 0.5 / fps || Math.abs(gap) > leap ? target : at + gap * (1 - Math.exp(-elapsed / glide))
      if (target !== 0) turned = true
      if (context !== undefined && running()) {
        startBand(context)
        if (Math.abs(next - at) < leap) play(context, at, next)
        setMood(context, next, options.track.showing?.(scrolled) === false)
        const turning = Math.min(1, speed / 2400)
        clatter?.gain.setTargetAtTime(0.4 * turning, context.currentTime, 0.05)
        clatterSource?.playbackRate.setTargetAtTime(0.55 + 1.1 * turning, context.currentTime, 0.05)
      }
      at = next
      options.picture.show(at)
      let part = 0
      starts.forEach((start, index) => {
        if (start <= at) part = index
      })
      return { part, end: at >= endFrom, turned, heard: running() && wantSound && bandStarted, second: at }
    },
    close: () => {
      options.picture.close()
      playing?.stop()
      void context?.close().catch(() => undefined)
    },
  }
}
