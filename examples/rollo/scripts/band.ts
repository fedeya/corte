// The reel's band and its foley, played on recorded instruments: General MIDI from the MuseScore
// General SoundFont (MIT), through FluidSynth, then FFmpeg's narrow band, as a 1928 optical track.
//
//   bun examples/rollo/scripts/band.ts <the docs app>
//   ONLY=stab,pluck bun examples/rollo/scripts/band.ts <the docs app>
//
// Writes the home page's two band loops, Clac's theme and its other face, to <docs>/public/rollo,
// and the foley the films play to examples/rollo/assets/foley. Needs `fluidsynth` and `ffmpeg`, and
// the SoundFont at $SOUNDFONT or in corte's cache. ONLY names the loops and sounds to make again
// (`chuckle` for the three laughs), and leaves the rest as they are.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

const docs = process.argv[2]
if (docs === undefined) throw new Error("usage: bun examples/rollo/scripts/band.ts <the docs app>")
const soundFont = process.env.SOUNDFONT ?? join(homedir(), ".cache/corte/sounds/MuseScore_General.sf2")
const foley = join(import.meta.dirname, "../assets/foley")
const work = mkdtempSync(join(tmpdir(), "rollo-band-"))
mkdirSync(foley, { recursive: true })
const only = process.env.ONLY?.split(",")
/** Whether to make `name` this time. */
const wanted = (name: string) => only === undefined || only.includes(name)

// --- MIDI -----------------------------------------------------------------------------------------

/** A note, in beats: when, how long, which key, how hard (0 to 1), on which channel (9: drums). */
interface Note {
  readonly at: number
  readonly length: number
  readonly key: number
  readonly velocity: number
  readonly channel: number
}
/** Anything else a channel is told at a beat: a pitch bend (-1 to 1) or a controller. */
type Control =
  | { readonly at: number; readonly channel: number; readonly bend: number }
  | { readonly at: number; readonly channel: number; readonly controller: number; readonly value: number }

interface Score {
  readonly tempo: number
  readonly programs: Readonly<Record<number, number>>
  readonly notes: ReadonlyArray<Note>
  readonly controls?: ReadonlyArray<Control>
  /** Beats to keep rendering after the last note, for the tails. */
  readonly tail?: number
}

const ppq = 480
const vlq = (value: number) => {
  const bytes = [value & 0x7f]
  for (let rest = value >> 7; rest > 0; rest >>= 7) bytes.unshift((rest & 0x7f) | 0x80)
  return bytes
}

/** A standard MIDI file, format 0, of a score. */
const midi = (score: Score): Uint8Array => {
  const events: Array<{ tick: number; order: number; bytes: ReadonlyArray<number> }> = []
  const at = (beat: number) => Math.max(0, Math.round(beat * ppq))
  const micros = Math.round(60_000_000 / score.tempo)
  events.push({
    tick: 0,
    order: 0,
    bytes: [0xff, 0x51, 0x03, (micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff],
  })
  for (const [channel, program] of Object.entries(score.programs)) {
    const c = Number(channel)
    events.push({ tick: 0, order: 1, bytes: [0xc0 | c, program] })
    // The pitch wheel's range, twelve semitones each way.
    for (const [controller, value] of [
      [101, 0],
      [100, 0],
      [6, 12],
      [38, 0],
    ] as const) {
      events.push({ tick: 0, order: 2, bytes: [0xb0 | c, controller, value] })
    }
  }
  for (const control of score.controls ?? []) {
    if ("bend" in control) {
      const value = Math.max(0, Math.min(16_383, Math.round(8192 + control.bend * 8191)))
      events.push({ tick: at(control.at), order: 3, bytes: [0xe0 | control.channel, value & 0x7f, value >> 7] })
    } else {
      events.push({
        tick: at(control.at),
        order: 3,
        bytes: [0xb0 | control.channel, control.controller, control.value],
      })
    }
  }
  let last = 0
  for (const note of score.notes) {
    const velocity = Math.max(1, Math.min(127, Math.round(note.velocity * 127)))
    events.push(
      { tick: at(note.at), order: 5, bytes: [0x90 | note.channel, note.key, velocity] },
      { tick: at(note.at + note.length), order: 4, bytes: [0x80 | note.channel, note.key, 0] },
    )
    last = Math.max(last, note.at + note.length)
  }
  // A last event after the tails, so the renderer plays them out.
  events.push({ tick: at(last + (score.tail ?? 2)), order: 6, bytes: [0xb0, 110, 0] })
  events.sort((a, b) => a.tick - b.tick || a.order - b.order)
  const track: Array<number> = []
  let now = 0
  for (const event of events) {
    track.push(...vlq(event.tick - now), ...event.bytes)
    now = event.tick
  }
  track.push(0, 0xff, 0x2f, 0x00)
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (ppq >> 8) & 0xff, ppq & 0xff]
  const length = track.length
  return new Uint8Array([
    ...header,
    0x4d,
    0x54,
    0x72,
    0x6b,
    (length >> 24) & 0xff,
    (length >> 16) & 0xff,
    (length >> 8) & 0xff,
    length & 0xff,
    ...track,
  ])
}

const run = (command: ReadonlyArray<string>) => {
  const result = spawnSync(command[0] ?? "", command.slice(1), { encoding: "utf8" })
  if (result.status !== 0) throw new Error(`${command[0]} failed: ${result.stderr}`)
}

/**
 * Where a score is played: dry, in the orchestra pit (FluidSynth's room as it comes), or in a great
 * hall, for Clac's other face: a sound with a long tail that hangs in the dark.
 */
type Room = "dry" | "pit" | "hall"
const rooms: Record<Room, ReadonlyArray<string>> = {
  dry: ["-R", "0"],
  pit: ["-R", "1"],
  hall: [
    "-R",
    "1",
    "-o",
    "synth.reverb.room-size=0.98",
    "-o",
    "synth.reverb.level=0.95",
    "-o",
    "synth.reverb.damp=0.25",
    "-o",
    "synth.reverb.width=100",
  ],
}

/** Renders a score to a stereo WAV, in a room. */
const render = (name: string, score: Score, room: Room) => {
  const mid = join(work, `${name}.mid`)
  const wav = join(work, `${name}.wav`)
  writeFileSync(mid, midi(score))
  run(["fluidsynth", "-ni", "-q", "-g", "0.6", "-r", "44100", ...rooms[room], "-C", "0", "-F", wav, soundFont, mid])
  return wav
}

/** The optical track: mono, nothing under 110 Hz or over 5.5 kHz, the peaks held in. */
const optical = "highpass=f=110,lowpass=f=5500,acompressor=threshold=0.25:ratio=3:attack=5:release=80"
/**
 * Clac's other face is not on the optical track: what frightens is the rumble under it and the
 * hiss over it, so its sounds keep the lows and the highs the band's lose.
 */
const open = "highpass=f=28,lowpass=f=11000"

// --- The band ---------------------------------------------------------------------------------------

const tempo = 120
const bars = 16
const loopBeats = bars * 4
const loopSeconds = (loopBeats * 60) / tempo

type ChordName = "F" | "D7" | "G7" | "C7" | "Bb" | "Bbm"
/** Clac's theme's changes, a chord or two a bar: a ragtime circle, then the bridge. */
const changes: ReadonlyArray<ReadonlyArray<ChordName>> = [
  ["F"],
  ["D7"],
  ["G7"],
  ["C7"],
  ["F"],
  ["D7"],
  ["G7", "C7"],
  ["F"],
  ["Bb"],
  ["Bbm"],
  ["F"],
  ["D7"],
  ["G7"],
  ["C7"],
  ["F", "D7"],
  ["G7", "C7"],
]
/** Each bar's tune: [beat, beats, key]. Its first bar is Clac's motif, up and down the F chord. */
const tune: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
  [
    [0, 0.5, 72],
    [0.5, 0.5, 69],
    [1, 0.5, 65],
    [1.5, 0.5, 69],
    [2, 1, 72],
    [3, 0.5, 73],
    [3.5, 0.5, 74],
  ],
  [
    [0, 1, 78],
    [1, 1, 77],
    [2, 2, 76],
  ],
  [
    [0, 0.5, 74],
    [0.5, 0.5, 71],
    [1, 0.5, 67],
    [1.5, 0.5, 71],
    [2, 1, 74],
    [3, 1, 77],
  ],
  [
    [0, 1.5, 76],
    [1.5, 0.5, 72],
    [2, 2, 70],
  ],
  [
    [0, 0.5, 72],
    [0.5, 0.5, 69],
    [1, 0.5, 65],
    [1.5, 0.5, 69],
    [2, 1, 72],
    [3, 0.5, 73],
    [3.5, 0.5, 74],
  ],
  [
    [0, 1, 78],
    [1, 1, 77],
    [2, 2, 76],
  ],
  [
    [0, 1, 74],
    [1, 1, 71],
    [2, 1, 76],
    [3, 1, 70],
  ],
  [
    [0, 1, 69],
    [1, 0.5, 67],
    [1.5, 0.5, 69],
    [2, 2, 65],
  ],
  [
    [0, 1, 74],
    [1, 0.5, 72],
    [1.5, 0.5, 70],
    [2, 1, 77],
    [3, 1, 74],
  ],
  [
    [0, 1, 73],
    [1, 0.5, 72],
    [1.5, 0.5, 70],
    [2, 2, 77],
  ],
  [
    [0, 1, 72],
    [1, 1, 69],
    [2, 1, 65],
    [3, 1, 69],
  ],
  [
    [0, 2, 78],
    [2, 1, 74],
    [3, 1, 72],
  ],
  [
    [0, 0.5, 71],
    [0.5, 0.5, 74],
    [1, 0.5, 77],
    [1.5, 0.5, 79],
    [2, 2, 77],
  ],
  [
    [0, 0.5, 70],
    [0.5, 0.5, 72],
    [1, 0.5, 76],
    [1.5, 0.5, 79],
    [2, 2, 82],
  ],
  [
    [0, 1, 81],
    [1, 1, 77],
    [2, 2, 78],
  ],
  [
    [0, 1, 79],
    [1, 1, 74],
    [2, 1, 76],
    [3, 1, 70],
  ],
]
const sweetChords: Record<
  ChordName,
  { readonly voicing: ReadonlyArray<number>; readonly root: number; readonly fifth: number }
> = {
  F: { voicing: [57, 60, 65], root: 41, fifth: 36 },
  D7: { voicing: [54, 57, 60, 62], root: 38, fifth: 45 },
  G7: { voicing: [55, 59, 62, 65], root: 43, fifth: 38 },
  C7: { voicing: [55, 58, 60, 64], root: 36, fifth: 43 },
  Bb: { voicing: [58, 62, 65], root: 46, fifth: 41 },
  Bbm: { voicing: [58, 61, 65], root: 46, fifth: 41 },
}
/** Seeded jitter, so a band of machines plays a little like people. */
const jitter = (() => {
  let state = 7
  return (amount: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return (state / 0xff_ff_ff_ff - 0.5) * 2 * amount
  }
})()

/** A score `repeats` times round, each the same to the note, so the loop meets itself. */
const repeated = (once: Score, repeats: number): Score => ({
  ...once,
  notes: Array.from({ length: repeats }, (_, r) =>
    once.notes.map((note) => ({ ...note, at: note.at + r * loopBeats })),
  ).flat(),
})

/** Where each chord of a bar starts and ends. */
const chordsOf = (bar: number) => {
  const names = changes[bar] ?? ["F"]
  return names.map((name, index) => ({ name, from: (index * 4) / names.length, to: ((index + 1) * 4) / names.length }))
}

/** The band in a 1928 orchestra pit: clarinet with the tune, xylophone answering, banjo, tuba, traps. */
const sweet = (): Score => {
  const notes: Array<Note> = []
  {
    for (let bar = 0; bar < bars; bar++) {
      const start = bar * 4
      // A touch of swing on the off-beats.
      const swing = (beat: number) => (beat % 1 === 0.5 ? beat + 0.06 : beat)
      for (const [beat, length, key] of tune[bar] ?? []) {
        notes.push({
          at: start + swing(beat) + jitter(0.01),
          length: length * 0.9,
          key,
          velocity: 0.78 + jitter(0.06) + (beat % 1 === 0 ? 0.05 : 0),
          channel: 0,
        })
      }
      for (const { name, from, to } of chordsOf(bar)) {
        const chord = sweetChords[name]
        // Tuba: root on the one, fifth on the three.
        notes.push({ at: start + from, length: 0.8, key: chord.root, velocity: 0.8 + jitter(0.04), channel: 3 })
        if (to - from >= 4) {
          notes.push({ at: start + from + 2, length: 0.8, key: chord.fifth, velocity: 0.72 + jitter(0.04), channel: 3 })
        }
        // Banjo: the chord on two and four, strummed.
        for (let beat = from + 1; beat < to; beat += 2) {
          chord.voicing.forEach((key, index) =>
            notes.push({
              at: start + beat + index * 0.018,
              length: 0.35,
              key,
              velocity: 0.62 + jitter(0.05),
              channel: 2,
            }),
          )
        }
      }
      // Traps: a soft bass drum on one and three, the woodblock on two and four.
      for (const beat of [0, 2]) notes.push({ at: start + beat, length: 0.2, key: 35, velocity: 0.55, channel: 9 })
      for (const beat of [1, 3]) {
        notes.push({ at: start + beat, length: 0.1, key: 77, velocity: 0.42 + jitter(0.05), channel: 9 })
      }
      // The xylophone giggles down the F chord where each phrase ends.
      if (bar % 4 === 3) {
        ;[89, 84, 81, 77, 72].forEach((key, index) =>
          notes.push({ at: start + 3 + index * 0.2, length: 0.15, key, velocity: 0.7 - index * 0.05, channel: 1 }),
        )
      }
      // And doubles Clac's motif an octave up when it comes round.
      if (bar === 0 || bar === 4) {
        for (const [beat, length, key] of (tune[bar] ?? []).slice(0, 5)) {
          notes.push({ at: start + swing(beat), length: length * 0.5, key: key + 12, velocity: 0.5, channel: 1 })
        }
      }
      // A cymbal choked on the bridge's way in.
      if (bar === 7) notes.push({ at: start + 3.5, length: 0.25, key: 49, velocity: 0.5, channel: 9 })
    }
  }
  return { tempo, programs: { 0: 71, 1: 13, 2: 105, 3: 58 }, notes, tail: 2 }
}

/** The other face's changes: the same circle gone wrong, minor and diminished. */
const darkChanges = [
  "Fm",
  "Db",
  "Gdim",
  "C7",
  "Fm",
  "Db",
  "Gdim",
  "Fm",
  "Bbm",
  "Gb",
  "Fm",
  "Db",
  "Gdim",
  "C7",
  "Fm",
  "C7",
] as const
const darkVoicings: Record<
  (typeof darkChanges)[number],
  { readonly voicing: ReadonlyArray<number>; readonly pedal: number }
> = {
  Fm: { voicing: [41, 44, 48], pedal: 29 },
  Db: { voicing: [37, 41, 44], pedal: 25 },
  Gdim: { voicing: [43, 46, 49], pedal: 31 },
  C7: { voicing: [36, 40, 46], pedal: 24 },
  Bbm: { voicing: [46, 49, 53], pedal: 34 },
  Gb: { voicing: [42, 46, 49], pedal: 30 },
}
/** What the music box plays of Clac's tune, gone minor: a note a half bar, the second one falling. */
const darkTune = [77, 80, 84, 80, 79, 76, 73, 72, 77, 80, 84, 85, 84, 80, 79, 77]

/**
 * The other face: an organ's pedal under it all, as a 1925 picture palace's organ played the
 * phantom; the music box out of tune; low strings shivering; a heart on the timpani.
 */
const dark = (): Score => {
  const notes: Array<Note> = []
  darkChanges.forEach((chord, bar) => {
    const start = bar * 4
    const { voicing, pedal } = darkVoicings[chord]
    notes.push({ at: start, length: 4, key: pedal, velocity: 0.7, channel: 2 })
    for (const key of voicing) notes.push({ at: start, length: 4, key, velocity: 0.38, channel: 1 })
    const top = darkTune[bar] ?? 77
    notes.push(
      { at: start, length: 1.8, key: top, velocity: 0.5, channel: 0 },
      { at: start + 2, length: 1.5, key: top - (bar % 2 === 0 ? 4 : 3), velocity: 0.4, channel: 0 },
      { at: start, length: 0.3, key: 36, velocity: 0.55, channel: 3 },
      { at: start + 0.4, length: 0.3, key: 36, velocity: 0.4, channel: 3 },
    )
  })
  // The music box a hair flat: sour.
  return {
    tempo,
    programs: { 0: 10, 1: 44, 2: 19, 3: 47 },
    notes,
    controls: [{ at: 0, channel: 0, bend: -0.03 }],
    tail: 4,
  }
}

/**
 * A loop for the page: three times round, so each note rings on into the next, and the middle one
 * cut out with half a second either side, the page looping the middle (src/rollo/cinema.ts).
 */
const bandLoop = (name: string, score: () => Score, loudness: number, room: Room, chain: string) => {
  if (!wanted(name)) return
  const wav = render(name, repeated(score(), 3), room)
  const pad = 0.5
  const out = join(docs, "public/rollo", `${name}.mp3`)
  // The chain runs over all three times round, so it has settled by the middle; the gain is one
  // number for the whole loop, so the seam stays where it was.
  const middle = join(work, `${name}-middle.wav`)
  run([
    "ffmpeg",
    "-loglevel",
    "error",
    "-y",
    "-i",
    wav,
    "-af",
    `${chain},atrim=start=${loopSeconds - pad}:end=${2 * loopSeconds + pad},asetpts=N/SR/TB`,
    "-ac",
    "1",
    "-ar",
    "44100",
    middle,
  ])
  const measured = spawnSync("ffmpeg", ["-i", middle, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" }).stderr
  const integrated = Number(/Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/.exec(measured)?.[1] ?? String(loudness))
  run([
    "ffmpeg",
    "-loglevel",
    "error",
    "-y",
    "-i",
    middle,
    "-af",
    `volume=${(loudness - integrated).toFixed(2)}dB`,
    "-b:a",
    "112k",
    out,
  ])
  console.log(`${name}: a ${loopSeconds} s loop at ${loudness} LUFS → ${out}`)
}

bandLoop("clac-band", sweet, -20, "pit", optical)
bandLoop("clac-dark", dark, -22, "hall", open)

// --- Foley -------------------------------------------------------------------------------------------

/** A sound for the films, as a score of its own, written to assets/foley/<name>.flac. */
const sound = (name: string, score: Score, peak = -3, room: Room = "dry", chain = optical) => {
  if (!wanted(name)) return
  const wav = render(`foley-${name}`, score, room)
  const out = join(foley, `${name}.flac`)
  run([
    "ffmpeg",
    "-loglevel",
    "error",
    "-y",
    "-i",
    wav,
    "-af",
    `silenceremove=start_periods=1:start_threshold=-60dB,areverse,silenceremove=start_periods=1:start_threshold=-60dB,areverse,${chain}`,
    "-ac",
    "1",
    "-ar",
    "44100",
    join(work, `${name}-1.wav`),
  ])
  // Each one's peak where it was asked to be, so a cue's gain means the same for all of them.
  const probe = spawnSync("ffmpeg", ["-i", join(work, `${name}-1.wav`), "-af", "volumedetect", "-f", "null", "-"], {
    encoding: "utf8",
  })
  const max = Number(/max_volume: (-?[\d.]+) dB/.exec(probe.stderr)?.[1] ?? "0")
  run([
    "ffmpeg",
    "-loglevel",
    "error",
    "-y",
    "-i",
    join(work, `${name}-1.wav`),
    "-af",
    `volume=${(peak - max).toFixed(2)}dB`,
    out,
  ])
  console.log(`foley ${name} → assets/foley/${name}.flac`)
}
const hit = (key: number, velocity = 1, at = 0): Note => ({ at, length: 0.3, key, velocity, channel: 9 })
const drums = (notes: ReadonlyArray<Note>, tail = 1.5): Score => ({ tempo: 120, programs: {}, notes, tail })

// Clac's clap: wood on wood, a woodblock and the claves at once.
sound("clap", drums([hit(76), hit(75, 0.85), hit(37, 0.7)]))
// A small wooden tock, what lands and pops.
sound("tock", drums([hit(77, 0.9)]), -6)
// The bass drum and the crash: the snap, the cut.
sound("crash", drums([hit(36), hit(49), hit(57, 0.8)], 3))
// The bass drum and a floor tom: something heavy lands.
sound("thud", drums([hit(36), hit(41, 0.9)]))
// A snare roll, swelling: the typewriter rolls in.
sound(
  "roll",
  drums(
    Array.from({ length: 16 }, (_, index) => hit(38, 0.25 + index * 0.045, index * 0.125)),
    0.5,
  ),
)
// A cymbal swelling under a lunge.
sound(
  "swell",
  drums(
    Array.from({ length: 10 }, (_, index) => hit(51, 0.2 + index * 0.08, index * 0.1)),
    1.5,
  ),
)

/** A slide whistle: the whistle preset, its pitch wheel swept from `from` to `to` (-1 to 1). */
const slide = (key: number, from: number, to: number, beats: number): Score => ({
  tempo: 120,
  programs: { 0: 78 },
  notes: [{ at: 0, length: beats, key, velocity: 0.9, channel: 0 }],
  controls: Array.from({ length: 33 }, (_, index) => ({
    at: (index / 32) * beats,
    channel: 0,
    bend: from + ((to - from) * index) / 32,
  })),
  tail: 0.3,
})
sound("slide-up", slide(79, -1, 1, 0.7))
sound("slide-down", slide(84, 1, -1, 1))

// The carriage's bell.
sound(
  "bell",
  { tempo: 120, programs: { 0: 9 }, notes: [{ at: 0, length: 0.2, key: 96, velocity: 0.9, channel: 0 }], tail: 2 },
  -6,
)
// A celesta's sparkle, up the F chord.
sound(
  "sparkle",
  {
    tempo: 120,
    programs: { 0: 8 },
    notes: [72, 77, 81, 84, 89].map((key, index) => ({
      at: index * 0.14,
      length: 0.5,
      key,
      velocity: 0.7,
      channel: 0,
    })),
    tail: 2,
  },
  -6,
)

// The other face: the organ, every stop out, on a cluster at the bottom of the pedals, a tam-tam
// and the bass drum under it, hanging in the hall. It comes in over 50 ms rather than at once, and
// without the rumble under 45 Hz that only beats in the ear: the fright, not the headache.
sound(
  "stab",
  {
    tempo: 120,
    programs: { 0: 19, 1: 47 },
    notes: [
      ...[24, 25, 30, 36, 37, 42, 48].map((key) => ({ at: 0, length: 3, key, velocity: 1, channel: 0 })),
      { at: 0, length: 0.4, key: 36, velocity: 1, channel: 1 },
      hit(52),
      hit(35),
    ],
    tail: 4,
  },
  -2,
  "hall",
  "highpass=f=45,lowpass=f=11000,afade=t=in:st=0:d=0.05",
)

/**
 * Clac's laugh, said (scripts/Laugh.ts): a snicker, a chuckle and the whole thing, each taken lower
 * and slower than the one before, and hung in the hall.
 */
if (wanted("chuckle")) {
  const said = join(work, "laugh.mp4")
  const cli = join(import.meta.dirname, "../../../packages/cli/src/cli.ts")
  run(["bun", cli, "render", join(import.meta.dirname, "Laugh.ts"), "--output", said])
  const voice = join(work, "laugh.wav")
  run(["ffmpeg", "-loglevel", "error", "-y", "-i", said, "-vn", "-ac", "1", "-ar", "44100", voice])
  // Where each laugh starts and ends: between the silences.
  const silences = spawnSync("ffmpeg", ["-i", voice, "-af", "silencedetect=n=-45dB:d=0.6", "-f", "null", "-"], {
    encoding: "utf8",
  }).stderr
  const starts = [0, ...[...silences.matchAll(/silence_end: ([\d.]+)/g)].map((match) => Number(match[1]))]
  const ends = [...silences.matchAll(/silence_start: ([\d.]+)/g)].map((match) => Number(match[1]))
  // A hall's tail, as noise dying away, seeded so it is the same each time.
  const hall = join(work, "hall.wav")
  run([
    "ffmpeg",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "anoisesrc=d=2.8:c=pink:r=44100:a=0.6:seed=7",
    "-af",
    "afade=t=out:st=0:d=2.8:curve=exp",
    "-ac",
    "1",
    hall,
  ])
  const lower = [0.8, 0.76, 0.72]
  lower.forEach((rate, index) => {
    const from = starts[index] ?? 0
    const to = ends[index] ?? from + 2
    const out = join(work, `laugh-${index + 1}.wav`)
    run([
      "ffmpeg",
      "-loglevel",
      "error",
      "-y",
      "-i",
      voice,
      "-i",
      hall,
      "-filter_complex",
      `[0:a]atrim=start=${Math.max(0, from - 0.05)}:end=${to + 0.05},asetpts=N/SR/TB,asetrate=44100*${rate},aresample=44100,apad=pad_dur=2.5[v];[v][1:a]afir=dry=10:wet=7:gtype=gn,highpass=f=40`,
      out,
    ])
    const probe = spawnSync("ffmpeg", ["-i", out, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" })
    const max = Number(/max_volume: (-?[\d.]+) dB/.exec(probe.stderr)?.[1] ?? "0")
    run([
      "ffmpeg",
      "-loglevel",
      "error",
      "-y",
      "-i",
      out,
      "-af",
      `volume=${(-3 - max).toFixed(2)}dB`,
      join(foley, `chuckle-${index + 1}.flac`),
    ])
    console.log(`foley chuckle-${index + 1} → assets/foley/chuckle-${index + 1}.flac`)
  })
}

// "¡COR-TEN!" through a megaphone: a muted trumpet, two blasts, the second falling off.
sound("shout", {
  tempo: 120,
  programs: { 0: 59 },
  notes: [
    { at: 0, length: 0.55, key: 63, velocity: 1, channel: 0 },
    { at: 0.72, length: 0.9, key: 58, velocity: 1, channel: 0 },
  ],
  controls: [
    { at: 0, channel: 0, bend: 0 },
    { at: 1.3, channel: 0, bend: 0 },
    { at: 1.62, channel: 0, bend: -0.25 },
  ],
  tail: 0.5,
})

// The soprano: a choir's "aah" on one high line, G, A, then a top C held with all it has.
sound("opera", {
  tempo: 120,
  programs: { 0: 52 },
  notes: [
    { at: 0, length: 2.4, key: 79, velocity: 0.8, channel: 0 },
    { at: 2.4, length: 1.6, key: 81, velocity: 0.9, channel: 0 },
    { at: 4, length: 2.4, key: 84, velocity: 1, channel: 0 },
  ],
  controls: [
    { at: 0, channel: 0, controller: 1, value: 0 },
    { at: 1, channel: 0, controller: 1, value: 70 },
    { at: 4.5, channel: 0, controller: 1, value: 110 },
  ],
  tail: 0.6,
})

// The sign-off, from the bite under "THAT'S A CUT.": Clac's motif alone on the other face's music box,
// a hair flat, slowing, the last note left ringing.
sound(
  "music-box",
  {
    tempo: 96,
    programs: { 0: 10 },
    notes: [
      [0, 72],
      [0.55, 69],
      [1.15, 65],
      [1.8, 69],
      [2.6, 72],
      [3.6, 73],
      [4.8, 74],
    ].map(([at, key]) => ({ at: at ?? 0, length: 1.2, key: key ?? 72, velocity: 0.55, channel: 0 })),
    controls: [{ at: 0, channel: 0, bend: -0.06 }],
    tail: 3,
  },
  -5,
  "hall",
  open,
)
