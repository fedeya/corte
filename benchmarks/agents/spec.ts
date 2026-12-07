import { Schema } from "effect"

// What each brief asks for, in seconds, from the lengths of the sounds it supplies: the one place
// the briefs' numbers live. The briefs in briefs/ say the same in words; the checker holds a film
// to what this file derives.

export const Brief = Schema.Literals(["dialogue", "beat", "footage"])
export type Brief = typeof Brief.Type

export const Version = Schema.Literals(["initial", "revision", "retake"])
export type Version = typeof Version.Type

export const video = { width: 640, height: 360, fps: 30 } as const

/** The colours a film may fill its frame with, as the briefs give them. */
export const palette = {
  red: [255, 0, 0],
  blue: [0, 0, 255],
  green: [0, 255, 0],
  yellow: [255, 255, 0],
  white: [255, 255, 255],
  black: [0, 0, 0],
  /** Not a brief's: the colour round the code on every frame of the footage brief's demo.mp4. */
  magenta: [255, 0, 255],
} as const satisfies Record<string, readonly [number, number, number]>
export type Colour = keyof typeof palette

/** A sine heard from `from` to `to`, in seconds. */
export interface Tone {
  readonly hz: number
  readonly from: number
  readonly to: number
  /** How loud, from 0 to 1 of full scale: 0.3 when not given. */
  readonly gain?: number
  /**
   * The tone's pitch when footage plays it faster or slower with its pitch following, as a tape's
   * does: a film may keep `hz` or move to this.
   */
  readonly pitched?: number
}

/** A WAV file the brief supplies: what it holds, in its own seconds. */
export interface Fixture {
  readonly file: string
  readonly seconds: number
  readonly tones: ReadonlyArray<Tone>
}

// Times are rounded to the microsecond, so a sum of tenths compares equal to the tenth it makes.
const exact = (seconds: number) => Math.round(seconds * 1e6) / 1e6

/**
 * The video the footage brief supplies: 8 seconds at 30 fps, 640×360, each frame magenta round its
 * own index, written in binary in eight 40 px cells of the eighth row, white for a 1, the first cell
 * the highest bit; its sound a quiet 220 Hz bed throughout and a 1 kHz beep a second, each second's
 * at its own place and length, so its sound tells which second it is, as its picture does.
 */
/** A video a brief supplies, drawn as a code of its frames' indices, and its sound. */
export interface Source {
  readonly file: string
  readonly seconds: number
  readonly fps: number
  /** The cells of the 16×9 grid of 40 px cells holding a frame's index, the first the highest bit. */
  readonly code: { readonly row: number; readonly columns: ReadonlyArray<number> }
  readonly sound: Fixture
}

export const demo: Source = {
  file: "demo.mp4",
  seconds: 8,
  fps: 30,
  /** The cells holding a frame's index: row 7, columns 4 to 11 of the 16×9 grid of 40 px cells. */
  code: { row: 7, columns: [4, 5, 6, 7, 8, 9, 10, 11] },
  sound: {
    file: "demo.wav",
    seconds: 8,
    tones: [
      { hz: 220, from: 0, to: 8, gain: 0.1 },
      // A beep a second, each placed and timed apart from the others: second k's starts 0.3 + 0.04k
      // s in and lasts 0.1 + 0.02k s, so sound taken a second from where the picture is starts every
      // beep 40 ms off, 27 ms at 1.5 times, past the checker's 20.
      ...Array.from({ length: 8 }, (_, second) => {
        const from = exact(second + 0.3 + 0.04 * second)
        return { hz: 1000, from, to: exact(from + 0.1 + 0.02 * second) }
      }),
    ],
  },
}

/** A stretch of demo.mp4 placed in a film: at `at`, from its second `from` to `to`, `rate` times as fast. */
export interface Footage {
  readonly at: number
  readonly from: number
  readonly to: number
  readonly rate: number
}

/** What a film must show and play. */
export interface Spec {
  readonly duration: number
  /** Full-frame shots, each until the next one or the end. */
  readonly shots: ReadonlyArray<{ readonly colour: Colour; readonly from: number }>
  /** The white 120 px square at the frame's center. */
  readonly squares: ReadonlyArray<{ readonly from: number; readonly to: number }>
  /** Each fixture, placed. */
  readonly sounds: ReadonlyArray<{ readonly file: string; readonly at: number }>
  /** What the mix holds once placed, for the checker to listen for. */
  readonly tones: ReadonlyArray<Tone>
  /** demo.mp4's stretches, picture and sound together; each is a `magenta` shot in `shots`. */
  readonly footage: ReadonlyArray<Footage>
}

const tone = (file: string, hz: number, seconds: number): Fixture => ({
  file,
  seconds,
  tones: [{ hz, from: 0, to: seconds }],
})

// A beat's click: a 2 kHz burst of 30 ms on every beat, 16 beats, as long as the 16 beats.
const click = (bpm: number): Fixture => {
  const beat = 60 / bpm
  return {
    file: "click.wav",
    seconds: 16 * beat,
    tones: Array.from({ length: 16 }, (_, index) => ({ hz: 2000, from: index * beat, to: index * beat + 0.03 })),
  }
}

/** The sounds a brief supplies at a version: a revision swaps some of them for new takes. */
export const fixtures = (brief: Brief, version: Version): ReadonlyArray<Fixture> =>
  brief === "dialogue"
    ? [
        tone("a.wav", 440, 2.0),
        tone("b.wav", 660, version === "initial" ? 1.2 : version === "revision" ? 1.8 : 2.4),
        tone("c.wav", 990, 2.5),
      ]
    : brief === "beat"
      ? [click(version === "initial" ? 120 : 100), tone("hit.wav", 3000, 0.1)]
      : []

const lengthOf = (brief: Brief, version: Version, file: string) =>
  fixtures(brief, version).find((fixture) => fixture.file === file)?.seconds ?? Number.NaN

const placed = (brief: Brief, version: Version, file: string, at: number): ReadonlyArray<Tone> =>
  (fixtures(brief, version).find((fixture) => fixture.file === file)?.tones ?? []).map(({ hz, from, to }) => ({
    hz,
    from: at + from,
    to: at + to,
  }))

/**
 * Dialogue: three lines, a.wav, b.wav and c.wav, over a red, a blue and a green shot, with a white
 * square between the second and third. The revision gives b.wav a take half as long again and puts a
 * silent yellow second between the red and the blue shots.
 */
const dialogue = (version: Version): Spec => {
  const a = lengthOf("dialogue", version, "a.wav")
  const b = lengthOf("dialogue", version, "b.wav")
  const c = lengthOf("dialogue", version, "c.wav")
  const aAt = 0.5
  const redEnd = exact(aAt + a + 0.5)
  const blueAt = version === "initial" ? redEnd : exact(redEnd + 1)
  const bEnd = exact(blueAt + b)
  const greenAt = exact(bEnd + 0.6)
  const cAt = exact(greenAt + 0.2)
  const sounds = [
    { file: "a.wav", at: aAt },
    { file: "b.wav", at: blueAt },
    { file: "c.wav", at: cAt },
  ]
  return {
    duration: exact(cAt + c + 1),
    shots: [
      { colour: "red", from: 0 },
      ...(version === "initial" ? [] : [{ colour: "yellow" as const, from: redEnd }]),
      { colour: "blue", from: blueAt },
      { colour: "green", from: greenAt },
    ],
    squares: [{ from: exact(bEnd + 0.2), to: greenAt }],
    sounds,
    tones: sounds.flatMap(({ file, at }) => placed("dialogue", version, file, at)),
    footage: [],
  }
}

/**
 * Beat: four bars of four beats over click.wav, a shot a bar, cut on each bar's first beat, the
 * square flashing 0.1 s on each bar's second and fourth beats, and hit.wav on the green bar's first
 * beat. The revision brings a click track at 100 BPM and swaps the second and third bars, the hit
 * moving with the green bar.
 */
const beat = (version: Version): Spec => {
  const length = 60 / (version === "initial" ? 120 : 100)
  const bars: ReadonlyArray<Colour> =
    version === "initial" ? ["red", "blue", "green", "yellow"] : ["red", "green", "blue", "yellow"]
  const hitAt = exact(bars.indexOf("green") * 4 * length)
  const sounds = [
    { file: "click.wav", at: 0 },
    { file: "hit.wav", at: hitAt },
  ]
  return {
    duration: exact(16 * length),
    shots: bars.map((colour, bar) => ({ colour, from: exact(bar * 4 * length) })),
    squares: bars.flatMap((_, bar) =>
      [1, 3].map((beatInBar) => {
        const from = exact((bar * 4 + beatInBar) * length)
        return { from, to: exact(from + 0.1) }
      }),
    ),
    sounds,
    tones: sounds.flatMap(({ file, at }) => placed("beat", version, file, at)),
    footage: [],
  }
}

/** What of demo.mp4's sound a stretch plays, where the film plays it: whole tones only, as the stretch cuts the bed. */
const heardOf = ({ at, from, to, rate }: Footage): ReadonlyArray<Tone> =>
  demo.sound.tones.flatMap((tone) => {
    const start = Math.max(tone.from, from)
    const end = Math.min(tone.to, to)
    // A beep the stretch cuts into is left out of it: the briefs' stretches cut none.
    if (end <= start || (tone.hz !== 220 && (start > tone.from || end < tone.to))) return []
    return [
      {
        hz: tone.hz,
        from: exact(at + (start - from) / rate),
        to: exact(at + (end - from) / rate),
        ...("gain" in tone ? { gain: tone.gain } : {}),
        ...(rate === 1 ? {} : { pitched: exact(tone.hz * rate) }),
      },
    ]
  })

/**
 * Footage: a red second, demo.mp4 from its second 2 to 6 with its own sound, and a blue second. The
 * revision plays it from 1.25 to 5.75 at 1.5 times its speed, after a silent yellow second inserted
 * before it.
 */
const footage = (version: Version): Spec => {
  const stretch: Footage =
    version === "initial" ? { at: 1, from: 2, to: 6, rate: 1 } : { at: 2, from: 1.25, to: 5.75, rate: 1.5 }
  const blueAt = exact(stretch.at + (stretch.to - stretch.from) / stretch.rate)
  return {
    duration: exact(blueAt + 1),
    shots: [
      { colour: "red", from: 0 },
      ...(version === "initial" ? [] : [{ colour: "yellow" as const, from: 1 }]),
      { colour: "magenta", from: stretch.at },
      { colour: "blue", from: blueAt },
    ],
    squares: [],
    sounds: [],
    tones: heardOf(stretch),
    footage: [stretch],
  }
}

export const specOf = (brief: Brief, version: Version): Spec =>
  brief === "dialogue" ? dialogue(version) : brief === "beat" ? beat(version) : footage(version)

/** A fixture as 16-bit mono PCM at 48 kHz, its tones summed, each faded in and out over 5 ms. */
export const wav = (fixture: Fixture): Uint8Array => {
  const rate = 48_000
  const samples = Math.round(fixture.seconds * rate)
  const data = new Int16Array(samples)
  const fade = 0.005
  const mixed = new Float64Array(samples)
  for (const tone of fixture.tones) {
    const { hz, from, to } = tone
    const level = tone.gain ?? 0.3
    for (let index = Math.round(from * rate); index < Math.min(samples, Math.round(to * rate)); index++) {
      const time = index / rate
      const gain = Math.min(1, (time - from) / fade, (to - time) / fade)
      mixed[index] = (mixed[index] ?? 0) + level * gain * Math.sin(2 * Math.PI * hz * (time - from))
    }
  }
  mixed.forEach((value, index) => {
    data[index] = Math.round(value * 32_767)
  })
  const bytes = new Uint8Array(44 + samples * 2)
  const view = new DataView(bytes.buffer)
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index))
  }
  text(0, "RIFF")
  view.setUint32(4, 36 + samples * 2, true)
  text(8, "WAVE")
  text(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, "data")
  view.setUint32(40, samples * 2, true)
  new Uint8Array(bytes.buffer, 44).set(new Uint8Array(data.buffer))
  return bytes
}
