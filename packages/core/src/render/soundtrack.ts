import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import type { FrameIndex, Spec } from "../composition.ts"
import * as Rate from "../internal/rate.ts"
import { Filter, type Role } from "../internal/timeline.ts"

// The FFmpeg graph that mixes a film's sound: each sound and line as a clip, rendered ahead with its
// gain and fades in it, and summed on two buses, the voices and everything under them, the music
// ducked under the voices.

/**
 * One placement of a sound or a line, as the mix plays it: its samples as a WAV, from the frame it
 * starts on, with its gain, its role and what it goes through before it's mixed.
 */
export interface Clip {
  readonly wav: Uint8Array
  /** The sound's name or the line's voice, for tests and for whoever reads a graph. */
  readonly name: string
  readonly startFrame: number
  readonly gain: number
  readonly role: Role
  readonly filters: ReadonlyArray<Filter>
}

/** Part of a film: `video.durationInFrames` of its `totalFrames`, from `startFrame`. */
export interface Window {
  readonly startFrame: FrameIndex
  readonly totalFrames: number
}

const sampleRate = 48_000
const mix = (labels: ReadonlyArray<string>) => `${labels.join("")}amix=inputs=${labels.length}:normalize=0`

// A space's sound, made by convolving with one: noise in each ear, apart so it's wide, dying away by
// 60 dB over its tail, scaled so it carries the energy of what goes in. The noise is a hash of the
// sample and the ear, not FFmpeg's random(), whose state starts the same in every channel: the same in
// both ears, it would be narrow, and the same on every render. `id` keeps its streams apart from
// another reverb's in the graph.
const reverb = (tail: Duration.Duration, wet: number, id: string) => {
  const seconds = Duration.toSeconds(tail)
  const decay = Math.log(1000) / seconds
  // Uniform noise has a power of a third, so this makes the response's energy one.
  const scale = 1 / Math.sqrt((sampleRate * seconds) / (3 * 2 * Math.log(1000)))
  // The fraction of a large sine, written without a comma, which would end the filter.
  const ear = (seed: number) => {
    const wave = `sin(n*12.9898+${(78.233 * seed).toFixed(3)})*43758.5453`
    return `((${wave}-floor(${wave}))*2-1)*${scale.toPrecision(6)}*exp(-${decay.toFixed(6)}*t)`
  }
  // Wet and dry at equal power: half and half at 0.5, the space alone at 1.
  const [dry, space] = [Math.cos((wet * Math.PI) / 2), Math.sin((wet * Math.PI) / 2)]
  return (
    `apad=pad_dur=${seconds.toFixed(3)},asplit=2[dry${id}][send${id}];` +
    `aevalsrc=exprs='${ear(1)}|${ear(2)}':s=${sampleRate}:d=${seconds.toFixed(3)},` +
    `aformat=sample_fmts=fltp:channel_layouts=stereo[space${id}];` +
    `[send${id}][space${id}]afir=irnorm=-1[wet${id}];` +
    `[dry${id}][wet${id}]amix=inputs=2:normalize=0:weights=${dry.toFixed(4)} ${space.toFixed(4)}`
  )
}

// The ffmpeg filters for one of a clip's filters; `id` names the streams of one that needs its own.
const effect = (id: string) =>
  Filter.match({
    Highpass: ({ frequency }) => `highpass=f=${frequency}:poles=2`,
    Lowpass: ({ frequency }) => `lowpass=f=${frequency}:poles=2`,
    Eq: ({ frequency, gain, width }) => `equalizer=f=${frequency}:t=o:w=${width}:g=${gain}`,
    Crush: ({ bits, sampleRate: kept }) =>
      `acrusher=bits=${bits}:mode=lin:mix=1:samples=${Math.max(1, Math.min(250, Math.round(sampleRate / kept)))}`,
    Compress: ({ amount }) =>
      // From a threshold of -6 dB at a ratio of 1, untouched, to -30 dB at 10, made up by up to 12 dB.
      `acompressor=threshold=${(10 ** (-(6 + 24 * amount) / 20)).toFixed(5)}:ratio=${(1 + 9 * amount).toFixed(3)}:` +
      `attack=5:release=80:makeup=${(10 ** ((12 * amount) / 20)).toFixed(4)}`,
    Reverb: ({ tail, wet }) => reverb(tail, wet, id),
    Pitch: ({ semitones }) => {
      // Played at another rate, which moves the pitch and the speed, then stretched back to its speed.
      const rate = Math.round(sampleRate * 2 ** (semitones / 12))
      return `asetrate=${rate},aresample=${sampleRate},atempo=${(sampleRate / rate).toFixed(6)}`
    },
    Tremolo: ({ frequency, depth }) => `tremolo=f=${frequency}:d=${depth}`,
    Drive: ({ amount }) => {
      // Pushed into a soft clipper, then brought back down near its own level.
      const gain = 1 + 15 * amount
      return `volume=${gain},asoftclip=type=tanh,volume=${(1 / Math.sqrt(gain)).toFixed(4)}`
    },
    Echo: ({ delay, decay }) => {
      // Four repeats, with room after the clip for them to ring out.
      const seconds = Duration.toSeconds(delay)
      const repeats = [1, 2, 3, 4]
      return (
        `apad=pad_dur=${(seconds * 5).toFixed(3)},aecho=in_gain=1:out_gain=0.9:` +
        `delays=${repeats.map((repeat) => Math.round(seconds * 1000 * repeat)).join("|")}:` +
        `decays=${repeats.map((repeat) => (decay ** repeat).toFixed(4)).join("|")}`
      )
    },
  })

/**
 * The inputs and the filter graph that mix `clips` into `[audio]` for `video`, or, with `stems`, also
 * the voices as `[voice]` and everything under them as `[under]`. Input 0 is the picture, or a silent
 * source in its place: the clips are inputs 1 on.
 */
export const ffmpegArgs = Effect.fn("Soundtrack.ffmpegArgs")(function* ({
  clips,
  video,
  directory,
  window,
  stems = false,
}: {
  readonly clips: ReadonlyArray<Clip>
  readonly video: Spec
  readonly directory: string
  readonly window?: Window | undefined
  readonly stems?: boolean
}) {
  const fs = yield* FileSystem.FileSystem
  // A frame's sound starts on the sample nearest its start, counted exactly at any rate.
  const samplesAt = (frame: number) => Rate.firstSample(frame, sampleRate, video.fps)
  const totalFrames = window?.totalFrames ?? video.durationInFrames
  const totalSamples = samplesAt(totalFrames)
  const outputSamples = samplesAt(video.durationInFrames)
  const startFrame = window?.startFrame ?? 0

  const inputs: Array<string> = []
  const filters: Array<string> = []
  const music: Array<string> = []
  const voices: Array<string> = []
  const other: Array<string> = []

  for (const [index, clip] of clips.entries()) {
    const input = index + 1
    const file = yield* fs.makeTempFileScoped({ directory, prefix: "clip-", suffix: ".wav" })
    yield* fs.writeFile(file, clip.wav)
    inputs.push("-f", "wav", "-i", file)
    const label = `[clip${input}]`
    filters.push(
      `[${input}:a:0]aformat=sample_fmts=fltp:sample_rates=${sampleRate}:channel_layouts=stereo,` +
        clip.filters.map((filter, at) => `${effect(`${input}_${at}`)(filter)},`).join("") +
        `volume=${clip.gain},adelay=${samplesAt(clip.startFrame)}S:all=1${label}`,
    )
    const bus = clip.role === "dialogue" ? voices : clip.role === "music" || clip.role === "ambience" ? music : other
    bus.push(label)
  }

  // Two buses: the voices, and everything under them, the music ducked under the voices.
  const under = [...other]
  const spoken: Array<string> = []
  if (music.length > 0 && voices.length > 0) {
    filters.push(
      // The compressor ends its output as soon as either input ends, dropping what it holds of the
      // other: FFmpeg reads each input on its own thread, so the sidechain can lag the music when the
      // music ends, and the music's last part would be lost. Neither ends: both run on in silence, the
      // sidechain so the music can recover after the last voice, until the slice below ends the mix.
      `${mix(music)},apad[music]`,
      `${mix(voices)},apad,asplit=2[voices][sidechain]`,
      "[music][sidechain]sidechaincompress=threshold=0.075:ratio=3:attack=8:release=150[ducked]",
    )
    under.push("[ducked]")
    spoken.push("[voices]")
  } else {
    under.push(...music)
    spoken.push(...voices)
  }
  // Slice after mixing so the limiter and ducking keep their history at the cut.
  const slice =
    window === undefined
      ? `atrim=end_sample=${totalSamples}`
      : `atrim=start_sample=${samplesAt(startFrame)}:end_sample=${samplesAt(startFrame + video.durationInFrames)},` +
        `asetpts=N/SR/TB,apad=whole_len=${outputSamples},atrim=end_sample=${outputSamples}`
  // The limiter looks at four times as many points as samples, so what it holds under -1.5 dB is
  // the true peak, which an encoder reaches, and not only the samples.
  const limiter =
    `aresample=${sampleRate * 4},` +
    "alimiter=limit=0.84:attack=4:release=65:level=false:latency=true," +
    `aresample=${sampleRate}`
  if (stems) {
    const bus = (labels: ReadonlyArray<string>) =>
      labels.length === 0
        ? `anullsrc=r=${sampleRate}:cl=stereo,atrim=end_sample=${totalSamples}`
        : `${mix(labels)},apad=whole_len=${totalSamples}`
    filters.push(
      `${bus(under)},asplit=2[undermix][understem]`,
      `${bus(spoken)},asplit=2[voicemix][voicestem]`,
      `[undermix][voicemix]amix=inputs=2:normalize=0,${limiter},${slice}[audio]`,
      `[understem]${slice}[under]`,
      `[voicestem]${slice}[voice]`,
    )
  } else {
    filters.push(`${mix([...under, ...spoken])},apad=whole_len=${totalSamples},${limiter},${slice}[audio]`)
  }
  return { inputs, filters: ["-filter_complex", filters.join(";")] }
})
