import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Audio from "../audio.ts"
import { AudioError } from "../audio.ts"
import type { FrameIndex, Spec } from "../composition.ts"

export interface Window {
  readonly startFrame: FrameIndex
  readonly totalFrames: number
}

const sampleRate = 48_000
const decode = Schema.decodeUnknownEffect(Audio.Timeline, { onExcessProperty: "error" })
const mix = (labels: ReadonlyArray<string>) => `${labels.join("")}amix=inputs=${labels.length}:normalize=0`

const effect = (filter: Audio.Filter): string => {
  switch (filter.kind) {
    case "highpass":
      return `highpass=f=${filter.frequency}:poles=2`
    case "lowpass":
      return `lowpass=f=${filter.frequency}:poles=2`
    case "drive": {
      // Pushed into a soft clipper, then brought back down near its own level.
      const gain = 1 + 15 * filter.amount
      return `volume=${gain},asoftclip=type=tanh,volume=${(1 / Math.sqrt(gain)).toFixed(4)}`
    }
    case "echo": {
      // Four repeats, with room after the clip for them to ring out.
      const repeats = [1, 2, 3, 4]
      return (
        `apad=pad_dur=${(filter.delay * 5).toFixed(3)},aecho=in_gain=1:out_gain=0.9:` +
        `delays=${repeats.map((repeat) => Math.round(filter.delay * 1000 * repeat)).join("|")}:` +
        `decays=${repeats.map((repeat) => (filter.decay ** repeat).toFixed(4)).join("|")}`
      )
    }
  }
}

export const ffmpegArgs = Effect.fn("Audio.ffmpegArgs")(function* ({
  audio,
  video,
  directory,
  window,
  codec = "aac",
  stems = false,
}: {
  /** AAC for MP4 and MOV, Opus for WebM, or PCM for a soundtrack on its own. */
  readonly codec?: "aac" | "opus" | "pcm"
  /**
   * Hands out the graph alone, for the caller to map: the mix as `[audio]`, and the two buses it
   * sums, the voices as `[voice]` and everything under them, ducked, as `[under]`.
   */
  readonly stems?: boolean
  readonly audio: Audio.TimelineInput | undefined
  readonly video: Spec
  readonly directory: string
  readonly window?: Window | undefined
}) {
  if (audio === undefined) return { inputs: [], output: ["-an"] }
  const { clips, duckMusic } = yield* decode(audio)
  if (clips.length === 0) return { inputs: [], output: ["-an"] }

  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const samplesAt = (frame: number) => Math.round((frame * sampleRate) / video.fps)
  const totalFrames = window?.totalFrames ?? video.durationInFrames
  const totalSamples = samplesAt(totalFrames)
  const outputSamples = samplesAt(video.durationInFrames)
  const startFrame = window?.startFrame ?? 0
  if (!Number.isSafeInteger(totalSamples) || outputSamples < 1 || startFrame + video.durationInFrames > totalFrames) {
    return yield* new AudioError({ message: "Video duration cannot be represented in 48 kHz audio samples" })
  }

  const inputs: Array<string> = []
  const filters: Array<string> = []
  const music: Array<string> = []
  const voices: Array<string> = []
  const other: Array<string> = []

  for (const [index, clip] of clips.entries()) {
    const cue = index + 1
    const start = clip.startFrame ?? 0
    const remaining = totalFrames - start
    if (remaining <= 0) {
      return yield* new AudioError({ message: `Audio clip ${cue} starts at frame ${start}, outside the video` })
    }
    const delay = samplesAt(start)
    const endFrame = start + Math.min(remaining, clip.durationInFrames ?? remaining)
    const length = samplesAt(endFrame) - delay
    const trimStart = samplesAt(clip.trimStartInFrames ?? 0)
    const trimEnd = trimStart + length
    if (!Number.isSafeInteger(trimEnd) || length < 1) {
      return yield* new AudioError({ message: `Audio clip ${cue} has an invalid 48 kHz sample range` })
    }

    const source = clip.source
    if (source.kind === "file") {
      const file = yield* (
        typeof source.path === "string" ? Effect.succeed(path.resolve(source.path)) : path.fromFileUrl(source.path)
      ).pipe(
        Effect.mapError(
          (cause) => new AudioError({ message: `Invalid path for audio clip ${cue}: ${source.path}`, cause }),
        ),
      )
      const info = yield* fs
        .stat(file)
        .pipe(
          Effect.mapError(
            (cause) => new AudioError({ message: `Cannot open audio clip ${cue}: ${file}\n${cause.message}`, cause }),
          ),
        )
      if (info.type !== "File") {
        return yield* new AudioError({ message: `Audio clip ${cue} is not a regular file: ${file}` })
      }
      inputs.push("-i", file)
    } else if (source.kind === "wav") {
      const file = yield* fs.makeTempFileScoped({ directory, prefix: "clip-", suffix: ".wav" })
      yield* fs.writeFile(file, source.bytes)
      inputs.push("-f", "wav", "-i", file)
    } else {
      return yield* new AudioError({
        message: `Audio clip ${cue} is speech that was never synthesized ("${source.text}"): prepare the composition with a Speech.Synthesizer`,
      })
    }

    const label = `[clip${cue}]`
    filters.push(
      `[${cue}:a:0]aformat=sample_fmts=fltp:sample_rates=${sampleRate}:channel_layouts=stereo,` +
        `atrim=start_sample=${trimStart}:end_sample=${trimEnd},asetpts=N/SR/TB,` +
        (clip.filters ?? []).map((filter) => `${effect(filter)},`).join("") +
        `volume=${clip.gain ?? 1},` +
        `adelay=${delay}S:all=1${label}`,
    )
    const bus = clip.role === "music" ? music : clip.role === "voice" ? voices : other
    bus.push(label)
  }

  // Two buses: the voices, and everything under them, the music ducked when it is.
  const under = [...other]
  const spoken: Array<string> = []
  if (duckMusic && music.length > 0 && voices.length > 0) {
    filters.push(
      `${mix(music)}[music]`,
      // Keep the sidechain running in silence after the last voice so the music can recover.
      `${mix(voices)},apad=whole_len=${totalSamples},asplit=2[voices][sidechain]`,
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
  const limiter = "alimiter=limit=0.89:attack=4:release=65:level=false:latency=true"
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
    return { inputs, output: ["-filter_complex", filters.join(";")] }
  }
  filters.push(`${mix([...under, ...spoken])},apad=whole_len=${totalSamples},${limiter},${slice}[audio]`)

  return {
    inputs,
    output: [
      "-filter_complex",
      filters.join(";"),
      ...(codec === "pcm" ? [] : ["-map", "0:v:0"]),
      "-map",
      "[audio]",
      ...(codec === "pcm"
        ? ["-c:a", "pcm_s16le"]
        : codec === "opus"
          ? ["-c:a", "libopus", "-b:a", "160k"]
          : // Preserve sample-accurate audio duration in the MP4 and MOV edit lists.
            ["-c:a", "aac", "-b:a", "192k", "-movie_timescale", String(sampleRate)]),
    ],
  }
})
