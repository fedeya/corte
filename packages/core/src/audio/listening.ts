import { analyse, bands, type Hz, Reading } from "@corte/audio/Analysis"
import { sampleRate } from "@corte/audio/Signal"
import type { Channels } from "@corte/runtime/Resample"
import * as Schema from "effect/Schema"
import * as Moment from "../moment.ts"
import * as Rate from "../time/rate.ts"

/** The handle a cut and the mix report share with a view. */
export const Listening = Schema.String.pipe(Schema.brand("corte/Mix/Listening"))
export type Listening = typeof Listening.Type

/**
 * What a cut has of something it listens to, frame by frame, for `Cut.level`, `Cut.spectrum`,
 * `Cut.waveform` and `Cut.onset` to read. The film makes it from its sound; read it with those.
 *
 * @category models
 */
export const Heard = Schema.Struct({
  ...Reading.fields,
  /** Its onsets, in order, to 10 ms. */
  onsets: Schema.Array(Moment.Moment),
}).check(
  Schema.makeFilter(
    ({ levels, spectrum, waveform }) =>
      (spectrum.length === levels.length * bands && waveform.length % 2 === 0) ||
      `what the film heard, as it analysed it: ${bands} spectrum bytes a frame and two waveform bytes a millisecond`,
  ),
)
export type Heard = typeof Heard.Type

/** What a cut hears, by the id of each listening. */
export const HeardById = Schema.Record(Schema.String, Heard)
export type HeardById = typeof HeardById.Type

/**
 * What a cut keeps of `channels`, the sound from the film's start at the mix's rate, over `frames`
 * frames at `fps`: each frame's level and spectrum over `hz`, the waveform, and the onsets.
 */
export const hear = (
  channels: Channels,
  options: { readonly frames: number; readonly fps: Moment.FrameRate; readonly hz?: Hz | undefined },
): Heard => {
  const { frames, fps, hz } = options
  const sampleAt = (frame: number) => Rate.firstSample(frame, sampleRate, fps)
  const { reading, onsets: seconds } = analyse(channels, { frames, sampleAt, hz })
  const end = Moment.fromFrameUnsafe(frames, fps).flicks
  const onsets = seconds
    .map((second) => Moment.fromFlicksUnsafe(Math.round(second * Moment.flicksPerSecond)))
    .filter((moment) => moment.flicks < end)
  return { ...reading, onsets }
}
