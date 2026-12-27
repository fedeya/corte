import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Span from "@corte/runtime/Span"
import * as Wav from "@corte/runtime/Wav"
import { stretch } from "@corte/audio/Pitch"
import { start as startPlayback } from "../audio/playback.ts"
import { placementOf, stripTarget, type VoiceStrip } from "../audio/routing.ts"
import { placeable } from "../audio/level.ts"
import { levelsOf } from "../audio/mix-filter.ts"
import { now, type OpenLine, type Recorder, type Request, refuse, type Take, Timeline } from "../film/timeline.ts"
import * as Moment from "../moment.ts"
import { occurrences } from "./pronunciation.ts"
import type { Voice } from "./voice.ts"

const seconds = (duration: Duration.Duration) => Number(Duration.toSeconds(duration).toFixed(4))
const fastest = 1.25
const slowest = 1 / fastest

// The same take may be placed several times. Always retime the original samples once,
// even after a chain of adjustments. The playback key describes precisely that edit.
const render = (source: Take, heard: number, total: number) => {
  const read = Wav.read(source.wav)
  if (read === undefined) return undefined
  const { channels, sampleRate } = read
  const cut = channels.map((channel) => channel.slice(0, source.heard))
  const speech = heard === source.heard ? cut : stretch(cut, heard, sampleRate)
  const tail = total - heard
  const made = speech.map((channel, index) => {
    if (tail === 0) return channel
    const output = new Float32Array(total)
    output.set(channel)
    const input = channels[index]
    if (input !== undefined) output.set(input.subarray(source.heard, source.heard + tail), heard)
    return output
  })
  const fade = Math.min(total, Math.round(0.005 * sampleRate))
  for (const channel of made) {
    for (let index = 0; index < fade; index++) {
      const at = total - fade + index
      channel[at] = (channel[at] ?? 0) * (0.5 + 0.5 * Math.cos((Math.PI * (index + 1)) / fade))
    }
  }
  return { wav: Wav.pcm16(made, sampleRate), sampleRate, samples: total, heard }
}

export const prepareTake = Effect.fnUntraced(function* (
  owner: Recorder,
  voice: VoiceStrip & { readonly speaker: string | undefined },
  id: string,
  text: string,
  asked: Request,
) {
  const {
    voice: key,
    implementation,
    line: { text: spoken, parts, speed },
  } = asked
  const pronounced = occurrences(parts ?? [], implementation.reads?.includes("ipa") ?? false)
  const who = `"${key}" says "${text}"`
  const { film } = owner
  const original = film.takes.get(id)
  const when = yield* now
  // Direct say requests a missing take only once its placement has passed validation.
  // A standalone take can affect the edit even when the film never plays it.
  const request = () => {
    if (original !== undefined) film.usedTakes.add(id)
    else if (!film.measuring) {
      owner.firstGuess ??= when
      film.requests.set(id, asked)
    }
  }
  const rate = original?.sampleRate ?? 24_000
  const duration = (samples: number) => Duration.seconds(samples / rate)
  // An estimate lets layout batch the first round of synthesis. No estimate survives in the edit.
  const words = text.split(/\s+/).filter((word) => word.length > 0).length
  const source = original?.heard ?? Math.max(1, Math.round((rate * (0.4 + words / 2.5)) / (speed ?? 1)))

  const version = (heard: number, total: number, playbackSpeed: number): Voice.Take => {
    const say = Effect.fnUntraced(function* (line: Voice.PlaybackOptions = {}) {
      const recorder = yield* Timeline
      if (recorder.film !== film) {
        return yield* refuse("line", `${who} with a take from another layout. Prepare it in this film.`)
      }
      yield* stripTarget(voice)
      // Its strip goes through the line's group, or its own: a dialogue group, so its lines stay dialogue.
      const through = line.through ?? voice.through
      if (through !== undefined && through.role !== "dialogue") {
        return yield* refuse(
          "group",
          `"${key}" says "${text}" through the group "${through.name}", which goes out as ${String(through.role)}: a voice's lines are dialogue, so give them a group of role "dialogue"`,
        )
      }
      if (through !== undefined) yield* stripTarget(through)

      const here = yield* now
      const mark = line.end
      if (mark !== undefined && !Moment.isMoment(mark)) {
        return yield* refuse(
          "line",
          `${who} with an invalid end. Give end a Moment and use take.fit to shorten a recording.`,
        )
      }
      if (mark !== undefined && !Moment.isGreaterThan(mark, here)) {
        return yield* refuse(
          "line",
          `${who} to end at ${Moment.toSeconds(mark)} s, which isn't after now, ${Moment.toSeconds(here)} s: a line ends after it's said`,
        )
      }
      const samples = mark === undefined ? total : heard
      const room = mark === undefined ? undefined : Moment.distance(here, mark)
      const length =
        original === undefined && room !== undefined ? Duration.min(duration(samples), room) : duration(samples)
      const end = mark ?? Moment.add(here, length)
      const start = mark === undefined ? here : Moment.subtract(mark, length)
      if (room !== undefined && Moment.isLessThan(start, here)) {
        return yield* refuse(
          "line",
          `${who} in ${seconds(length)} s, and its mark is ${seconds(room)} s from now. It would start ${seconds(Moment.distance(start, here))} s before now. Say it sooner, cut words, move the mark or use take.fit to shorten it.`,
        )
      }
      // Its envelopes may name its start and its end, which follows its take: without one yet, its
      // end is where its points let it be nearest the guess, and they're checked again with the take.
      const opens = new Map([["start", Duration.zero]])
      const ends =
        original === undefined
          ? placeable([line.gain, line.pan, ...levelsOf(line.filters)], "end", opens, length)
          : length
      const placement = yield* placementOf(
        `"${key}" says "${text}"`,
        `"${text}"`,
        line,
        new Map([...opens, ["end", ends]]),
      )

      request()
      let played = id
      if (original !== undefined && (heard !== original.heard || samples !== original.samples)) {
        played = JSON.stringify([id, { heard, samples }])
        const audio = film.takes.get(played) ?? render(original, heard, samples)
        if (audio === undefined) return yield* refuse("line", `${who} in a take corte can't read`)
        film.takes.set(played, audio)
        film.usedTakes.add(played)
      }
      const caption = line.caption === false ? undefined : (line.caption ?? text)
      const record: OpenLine = {
        voice: key,
        ...(voice.speaker === undefined ? {} : { speaker: voice.speaker }),
        text,
        ...(spoken === text || pronounced.some((reading) => reading.ipa !== undefined) ? {} : { said: spoken }),
        ...(pronounced.length === 0 ? {} : { pronounced }),
        ...(caption === undefined || caption.length === 0 ? {} : { caption }),
        ...(implementation.language === undefined ? {} : { language: implementation.language }),
        start,
        end,
        take: played,
        ...(playbackSpeed === 1 ? {} : { playbackSpeed }),
        ...placement,
        ...(through === undefined ? {} : { group: through.name }),
      }
      recorder.lines.push(record)
      const { stop: cut, ended } = yield* startPlayback(record, start, end)
      const said: Voice.Said = { start, end, stop: cut, ended }
      if (line.wait === false) return said
      // Waited on by the shot it's said in: if the line runs past the shot's length, that's what ran over.
      const inShot = recorder.shots.filter(({ outcome }) => outcome === "running").at(-1)
      if (inShot !== undefined) recorder.waited.set(record, inShot)
      yield* ended.pipe(Effect.onInterrupt(() => cut))
      return said
    })

    const take: Voice.Take = {
      spokenLength: duration(heard),
      length: duration(total),
      playbackSpeed,
      say,
      speed: Effect.fnUntraced(function* (factor) {
        const next = playbackSpeed * factor
        if (!Number.isFinite(next) || next < slowest || next > fastest) {
          return yield* refuse(
            "line",
            `${who} at ${next}× playback speed. Keep the combined speed between ${slowest} and ${fastest} times the original.`,
          )
        }
        const count = Math.max(1, Math.round(source / next))
        return version(count, count + Math.round((total - heard) / factor), next)
      }),
      fit: Effect.fnUntraced(function* (maximum) {
        const parsed = Span.parse(maximum)
        if (Option.isNone(parsed) || !Duration.isFinite(parsed.value) || !Duration.isPositive(parsed.value)) {
          return yield* refuse(
            "line",
            `${who} in ${String(maximum)}. Give take.fit a positive finite span such as "2 seconds".`,
          )
        }
        const room = parsed.value
        if (Duration.isLessThanOrEqualTo(take.length, room)) return take
        // Never round up past the deadline. An exact sample span can round down in nanoseconds.
        const nearest = Math.round(Duration.toSeconds(room) * rate)
        const count = Duration.isGreaterThan(duration(nearest), room) ? nearest - 1 : nearest
        if (count >= heard) return version(heard, count, playbackSpeed)
        if (count < 1 || source > count * fastest) {
          return yield* refuse(
            "line",
            `${who} in ${seconds(take.spokenLength)} s. Fitting it into ${seconds(room)} s would exceed ${fastest}× playback speed. Cut words or allow more time.`,
          )
        }
        return version(count, count, source / count)
      }),
    }
    return take
  }
  const take = version(source, original?.samples ?? source, 1)
  // A film can choose a completely different provider based on this value.
  // End this pass before returning an estimate to it. Freeze the batch too:
  // concurrent cuts and finalizers must not add speculative requests.
  const measure = Effect.suspend(() => {
    request()
    if (original !== undefined) return Effect.succeed(take)
    film.measuring = true
    return Effect.interrupt
  })
  return { measure, play: (line?: Voice.PlaybackOptions) => take.say(line) }
})
