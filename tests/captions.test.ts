import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { stereoPcm16 } from "./fixtures/wav.ts"
import { Captions } from "corte"
import { FrameIndex } from "corte/Composition"

const flac = new URL("./fixtures/brief.flac", import.meta.url)
const halfSecond = stereoPcm16(48_000, 24_000).bytes

it.effect("reads how long WAV and FLAC audio lasts from its header", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    expect(Captions.audioSeconds(halfSecond)).toBeCloseTo(0.5)
    expect(Captions.audioSeconds(yield* fs.readFile(yield* path.fromFileUrl(flac)))).toBeCloseTo(1.728, 3)
    expect(Captions.audioSeconds(new Uint8Array(64))).toBeUndefined()

    // A header cut off inside its fmt chunk says nothing about the length: a typed error, not a crash.
    const truncated = new Uint8Array(28)
    truncated.set(new TextEncoder().encode("RIFF"), 0)
    truncated.set(new TextEncoder().encode("WAVEfmt "), 8)
    expect(Captions.audioSeconds(truncated)).toBeUndefined()
    const error = yield* Effect.flip(
      Captions.cues({
        fps: 30,
        totalFrames: 30,
        clips: [{ source: { kind: "wav", bytes: truncated }, caption: "cut" }],
      }),
    )
    expect(error._tag).toBe("CaptionError")
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("times cues from their audio, lingers, and never overlaps the next one", () =>
  Effect.gen(function* () {
    const cues = yield* Captions.cues({
      fps: 10,
      totalFrames: 100,
      lingerFrames: 3,
      clips: [
        { source: { kind: "file", path: flac }, startFrame: FrameIndex.make(20), caption: "Second" },
        { source: { kind: "wav", bytes: halfSecond }, startFrame: FrameIndex.make(0), caption: "First" },
        { source: { kind: "wav", bytes: halfSecond }, startFrame: FrameIndex.make(6), caption: "Cut short" },
        { source: { kind: "wav", bytes: halfSecond }, startFrame: FrameIndex.make(50) },
      ],
    })
    expect(cues).toEqual([
      { text: "First", startFrame: 0, endFrame: 6 },
      { text: "Cut short", startFrame: 6, endFrame: 14 },
      { text: "Second", startFrame: 20, endFrame: 41 },
    ])
    expect(Captions.at(cues, 8)).toEqual({ text: "Cut short", age: 2, remaining: 6 })
    expect(Captions.at(cues, 15)).toBeUndefined()
    expect(Captions.toSrt(cues.slice(0, 1), 10)).toBe("1\n00:00:00,000 --> 00:00:00,600\nFirst\n")
    expect(Captions.toVtt(cues.slice(2), 10)).toBe("WEBVTT\n\n00:00:02.000 --> 00:00:04.100\nSecond\n")

    const unknown = yield* Effect.flip(
      Captions.cues({
        fps: 10,
        totalFrames: 10,
        clips: [{ source: { kind: "wav", bytes: new Uint8Array(64) }, caption: "?" }],
      }),
    )
    expect(unknown._tag).toBe("CaptionError")
  }).pipe(Effect.provide(BunServices.layer)),
)

it("names the speaker in WebVTT voice tags and before SubRip lines", () => {
  const list = [
    { text: "Cut! <now> & again", startFrame: 0, endFrame: 30, speaker: "DIRECTOR" },
    { text: "Fine.", startFrame: 30, endFrame: 45 },
  ]
  expect(Captions.toVtt(list, 30)).toBe(
    "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n<v DIRECTOR>Cut! &lt;now&gt; &amp; again\n\n00:00:01.000 --> 00:00:01.500\nFine.\n",
  )
  expect(Captions.toSrt(list, 30)).toBe(
    "1\n00:00:00,000 --> 00:00:01,000\nDIRECTOR: Cut! <now> & again\n\n2\n00:00:01,000 --> 00:00:01,500\nFine.\n",
  )
})
