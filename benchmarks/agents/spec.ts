import { Schema } from "effect"

// What each brief asks for, in seconds, from the lengths of the sounds it supplies: the one place
// the briefs' numbers live. The briefs in briefs/ say the same in words; the checker holds a film
// to what this file derives.

export const Brief = Schema.Literals(["dialogue", "beat"])
export type Brief = typeof Brief.Type

export const Version = Schema.Literals(["initial", "revision"])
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
} as const satisfies Record<string, readonly [number, number, number]>
export type Colour = keyof typeof palette

/** A sine heard from `from` to `to`, in seconds. */
export interface Tone {
  readonly hz: number
  readonly from: number
  readonly to: number
}

/** A WAV file the brief supplies: what it holds, in its own seconds. */
export interface Fixture {
  readonly file: string
  readonly seconds: number
  readonly tones: ReadonlyArray<Tone>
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
    ? [tone("a.wav", 440, 2.0), tone("b.wav", 660, version === "initial" ? 1.2 : 1.8), tone("c.wav", 990, 2.5)]
    : [click(version === "initial" ? 120 : 100), tone("hit.wav", 3000, 0.1)]

const lengthOf = (brief: Brief, version: Version, file: string) =>
  fixtures(brief, version).find((fixture) => fixture.file === file)?.seconds ?? Number.NaN

const placed = (brief: Brief, version: Version, file: string, at: number): ReadonlyArray<Tone> =>
  (fixtures(brief, version).find((fixture) => fixture.file === file)?.tones ?? []).map(({ hz, from, to }) => ({
    hz,
    from: at + from,
    to: at + to,
  }))

// Times are rounded to the microsecond, so a sum of tenths compares equal to the tenth it makes.
const exact = (seconds: number) => Math.round(seconds * 1e6) / 1e6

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
  }
}

export const specOf = (brief: Brief, version: Version): Spec =>
  brief === "dialogue" ? dialogue(version) : beat(version)

/** A fixture as 16-bit mono PCM at 48 kHz, each tone faded in and out over 5 ms. */
export const wav = (fixture: Fixture): Uint8Array => {
  const rate = 48_000
  const samples = Math.round(fixture.seconds * rate)
  const data = new Int16Array(samples)
  const fade = 0.005
  for (const { hz, from, to } of fixture.tones) {
    for (let index = Math.round(from * rate); index < Math.min(samples, Math.round(to * rate)); index++) {
      const time = index / rate
      const gain = Math.min(1, (time - from) / fade, (to - time) / fade)
      data[index] = Math.round(0.3 * gain * Math.sin(2 * Math.PI * hz * (time - from)) * 32_767)
    }
  }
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
