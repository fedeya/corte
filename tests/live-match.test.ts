import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import * as Match from "../examples/live/match.ts"
import { propsAt } from "../examples/live/Broadcast.ts"
import { fixturePath, readFixture } from "../examples/live/source.ts"
import { services } from "./support.ts"

// The live broadcast's match, folded from the fixture: the score and the ball at chosen times,
// a goal scored during the VAR replay, and the same state from the same log every time.

const fixture = readFixture(fixturePath).pipe(Effect.provide(services))

const ball = (events: ReadonlyArray<Match.Event>, time: number) => {
  const state = Match.at(events, time)
  return Match.ballAt(state.play, state.time)
}

describe("the live match", () => {
  it.effect("scores, reviews and disallows a goal, and keeps one scored during the replay", () =>
    Effect.gen(function* () {
      const events = yield* fixture
      const at = (time: number) => Match.at(events, time)

      expect(Match.score(at(1))).toBe(0)
      // The first goal is provisional until the next attack starts.
      expect(at(8.5).goals).toEqual([{ id: 1, at: 8, status: "provisional" }])
      expect(at(10).goals[0]?.status).toBe("confirmed")
      // The second is reviewed from 17: still counted while VAR looks at it.
      expect(Match.score(at(16))).toBe(2)
      expect(at(18).review).toMatchObject({ goal: 2, since: 17, from: 12, to: 16.5 })
      // During the replay a new attack starts and scores; a second pass adds nothing.
      expect(at(23.2).goals.map((goal) => goal.id)).toEqual([1, 2, 3])
      expect(at(24).goals).toHaveLength(3)
      // The replay ends at 26.6 by disallowing goal 2, and leaves goal 3 standing.
      expect(Match.score(at(26.5))).toBe(3)
      const after = at(27)
      expect(after.goals.map((goal) => goal.status)).toEqual(["confirmed", "disallowed", "provisional"])
      expect(Match.score(after)).toBe(2)
      // The decision stays on screen for two seconds, then the review is over.
      expect(Match.bannerAt(after)._tag).toBe("NoGoal")
      expect(at(28.7).review).toBeUndefined()
      expect(Match.score(at(40))).toBe(2)
      expect(at(40).goals.map((goal) => goal.status)).toEqual(["confirmed", "disallowed", "confirmed"])
    }),
  )

  it.effect("puts the ball where the play has it", () =>
    Effect.gen(function* () {
      const events = yield* fixture
      // At kickoff, on the centre spot.
      expect(ball(events, 0)).toEqual([0, Match.ballRadius, 0])
      // The goals' shots end in the net, beyond the goal line and between the posts.
      for (const time of [9, 16, 24]) {
        const [x, y, z] = ball(events, time)
        expect(x).toBeGreaterThan(Match.goalLine)
        expect(Math.abs(z)).toBeLessThan(Match.pitch.goalWidth / 2)
        expect(y).toBeLessThan(Match.pitch.goalHeight)
      }
      // Back on the centre spot for the restart, 3.5 seconds after each.
      expect(ball(events, 11.5)[0]).toBeLessThan(Match.goalLine - 10)
      expect(ball(events, 26.5)).toEqual([0, Match.ballRadius, 0])
      // During an attack it's carried from midfield towards the box.
      const [x13] = ball(events, 13)
      const [x14] = ball(events, 14)
      expect(x13).toBeGreaterThan(0)
      expect(x14).toBeGreaterThan(x13)
      expect(x14).toBeLessThan(Match.goalLine - 10)
    }),
  )

  it.effect("shows the replay at half speed, from behind the goal, without changing the match", () =>
    Effect.gen(function* () {
      const events = yield* fixture
      const live = Match.at(events, 22)
      const props = propsAt(events, live)
      expect(props.shot).toBe("BehindGoal")
      // 4.4 seconds into the replay, at half speed, is 2.2 seconds after it starts showing 12.
      expect(props.shown.time).toBeCloseTo(12 + (22 - 17 - Match.review.intro) * Match.review.speed, 9)
      expect(props.shown).toEqual(Match.at(events, props.shown.time))
      // The replay shows the past: it holds the goal under review, not the one scored since.
      expect(props.shown.goals.map((goal) => goal.id)).toEqual([1])
      expect(props.live.goals.map((goal) => goal.id)).toEqual([1, 2])
      expect(propsAt(events, Match.at(events, 27)).shot).toBe("Gantry")
    }),
  )

  it.effect("folds the same log to the same match, at once or event by event", () =>
    Effect.gen(function* () {
      const events = yield* fixture
      const times = Array.from({ length: 41 }, (_, i) => i)
      const first = times.map((time) => Match.at(events, time))
      const second = times.map((time) => Match.at(events, time))
      expect(second).toEqual(first)
      // As the host folds them: each event as it arrives, then the clock up to each frame.
      let state = Match.kickoff
      let next = 0
      for (const time of times) {
        while (next < events.length && (events[next]?.at ?? Infinity) <= time) {
          const event = events[next++]
          if (event !== undefined) state = Match.apply(state, event)
        }
        state = Match.advance(state, time)
        expect(state).toEqual(Match.at(events, time))
      }
    }),
  )
})
