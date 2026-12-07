import { describe, expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Moment } from "corte-video"
import * as Position from "../packages/cli/src/reading/position.ts"

const decode = Schema.decodeUnknownSync(Position.PositionText)
const decodeList = Schema.decodeUnknownSync(Position.PositionList)
const decodeRange = Schema.decodeUnknownSync(Position.RangeText)
const frame = (text: string, fps: number) => Effect.runSync(Position.toFrame(decode(text), Moment.FrameRate.make(fps)))
const span = (text: string, fps: number) =>
  Effect.runSync(Position.toSpan(decodeRange(text), Moment.FrameRate.make(fps)))
const failure = <A>(effect: Effect.Effect<A, Position.PositionError>) => Effect.runSync(Effect.flip(effect))

describe("positions", () => {
  it("reads a frame, seconds or a timecode as the same frame at the film's rate", () => {
    expect(frame("48", 30)).toBe(48)
    expect(frame("1.6s", 30)).toBe(48)
    expect(frame("00:00:01:18", 30)).toBe(48)
    // The same moment at another rate is another frame, at rates that don't divide a second too.
    expect(frame("1.6s", 24)).toBe(38)
    expect(frame("4", 27)).toBe(4)
    expect(frame("1s", 27)).toBe(27)
    expect(() => decode("1.6")).toThrow("Expected a frame (48), seconds (1.6s) or a timecode (00:00:01:18)")
    expect(() => decode("-1")).toThrow()
  })

  it("fails a position the film can't have, as an error and not a crash", () => {
    const tooFar = failure(Position.toFrame(decode("99999999999s"), Moment.FrameRate.make(30)))
    expect(tooFar.reason._tag).toBe("TooFarError")
    expect(tooFar.message).toBe("99999999999s is further into a film than corte counts")
    expect(() => decode("00:75:00:00")).toThrow()
    const pastRate = failure(Position.toFrame(decode("00:00:00:30"), Moment.FrameRate.make(27)))
    expect(pastRate.reason._tag).toBe("FrameOutOfSecondError")
    expect(pastRate.message).toBe("00:00:00:30 names a frame past the 27 a second this film has")
  })

  it("reads lists and ranges that mix them", () => {
    expect(
      decodeList("0,0.4s,00:00:01:18").map((at) => Effect.runSync(Position.toFrame(at, Moment.FrameRate.make(30)))),
    ).toEqual([0, 12, 48])
    expect(() => decodeList(Array.from({ length: 25 }, (_, index) => index).join(","))).toThrow("up to 24")
    expect(span("120:480", 30)).toEqual({ startFrame: 120, durationInFrames: 360 })
    expect(span("1s:3.5s", 30)).toEqual({ startFrame: 30, durationInFrames: 75 })
    expect(span("00:00:01:00:00:00:01:10", 30)).toEqual({ startFrame: 30, durationInFrames: 10 })
    expect(span("1s:00:00:03:00", 30)).toEqual({ startFrame: 30, durationInFrames: 60 })
    // A timecode next to a frame reads two ways: said in seconds, it reads one.
    expect(() => decodeRange("00:00:00:10:60")).toThrow(
      'The range "00:00:00:10:60" reads 2 ways, 00 to 00:00:10:60 or 00:00:00:10 to 60: say a frame in seconds (2s), or both ends as timecodes',
    )
    expect(span("00:00:00:10:2s", 30)).toEqual({ startFrame: 10, durationInFrames: 50 })
    const reversed = failure(Position.toSpan(decodeRange("2s:1s"), Moment.FrameRate.make(30)))
    expect(reversed.reason._tag).toBe("ReversedRangeError")
    expect(reversed.message).toBe("The range 2s:1s ends before it starts, at 30 fps")
  })

  it("names a frame with its timecode", () => {
    expect(Position.describe(48, Moment.FrameRate.make(30))).toBe("frame 48 (00:00:01:18)")
  })
})
