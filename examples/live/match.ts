import { Schema } from "effect"

// The match as a fold over timestamped events. Live play and the VAR replay read it the same way:
// the state at a time is the events received by then, folded in order, with the timed transitions
// between them (a shot reaching the net, a review ending) applied at their own times. Nothing here
// reads a clock, so a log folds to the same match every time.

/** What an agent's session sends: a run of tests started, they passed, a test was deleted. */
export const Kind = Schema.Literals(["TestsStarted", "TestsPassed", "TestDeleted"])
export type Kind = typeof Kind.Type

/** One line of the event source: `{"type":"TestsPassed"}`, with `at`, in match seconds, in a fixture. */
export const Line = Schema.Struct({
  type: Kind,
  at: Schema.optionalKey(Schema.Finite),
  /** Who sent it, for the ticker. */
  by: Schema.optionalKey(Schema.String),
})
export type Line = typeof Line.Type

/** An event as the match keeps it: when it was received, on the match clock, and its order of arrival. */
export const Event = Schema.Struct({
  kind: Kind,
  at: Schema.Finite,
  seq: Schema.Int,
  by: Schema.optionalKey(Schema.String),
})
export type Event = typeof Event.Type

const Vec2 = Schema.Tuple([Schema.Finite, Schema.Finite])
export type Vec2 = typeof Vec2.Type
export type Vec3 = readonly [x: number, y: number, z: number]

/** The pitch: 105 by 68 metres, the home side attacking the goal at +x. */
export const pitch = { length: 105, width: 68, goalWidth: 7.32, goalHeight: 2.44 } as const
export const goalLine = pitch.length / 2
export const ballRadius = 0.11

// How long things take, in match seconds.
const shotFlight = 0.9
const restartAfterShot = 3.5
/** A review: a card, the replay at half speed, then the decision on the live picture. */
export const review = { intro: 0.6, before: 3, after: 1.5, speed: 0.5, decision: 2 } as const
const replayLength = (review.before + review.after) / review.speed
const decidedAfter = review.intro + replayLength
const reviewLength = decidedAfter + review.decision

/** What the ball is doing, from `since`: circulating in midfield, an attack, or a shot and its rest in the net. */
export const Play = Schema.TaggedUnion({
  Open: { since: Schema.Finite, from: Vec2 },
  Attack: { since: Schema.Finite, from: Vec2, seed: Schema.Int },
  Shot: { since: Schema.Finite, from: Vec2, target: Vec2, goal: Schema.Int },
})
export type Play = typeof Play.Type

export const GoalStatus = Schema.Literals(["provisional", "confirmed", "disallowed"])
export const Goal = Schema.Struct({ id: Schema.Int, at: Schema.Finite, status: GoalStatus })
export type Goal = typeof Goal.Type

/** A VAR review of `goal`, started at `since`; the replay shows `from` to `to` on the match clock. */
export const Review = Schema.Struct({ goal: Schema.Int, since: Schema.Finite, from: Schema.Finite, to: Schema.Finite })
export type Review = typeof Review.Type

export const State = Schema.Struct({
  /** How far the fold has been taken, on the match clock. */
  time: Schema.Finite,
  play: Play,
  goals: Schema.Array(Goal),
  review: Schema.UndefinedOr(Review),
  /** Attacks started so far, which seeds each one's path. */
  attacks: Schema.Int,
  /** The last event folded in, for the ticker and for latency. */
  last: Schema.UndefinedOr(Event),
})
export type State = typeof State.Type

export const kickoff: State = {
  time: 0,
  play: { _tag: "Open", since: 0, from: [0, 0] },
  goals: [],
  review: undefined,
  attacks: 0,
  last: undefined,
}

/** Goals that stand or may still stand: a disallowed one doesn't count. */
export const score = (state: State) => state.goals.filter((goal) => goal.status !== "disallowed").length

// ─── The ball ──────────────────────────────────────────────────────────────────────────────────

const smooth = (k: number) => {
  const c = Math.min(1, Math.max(0, k))
  return c * c * (3 - 2 * c)
}
const mix = (a: number, b: number, k: number) => a + (b - a) * k
// A fixed pseudo-random number in [0, 1) for a seed, so a path is the same on every fold.
const hash = (seed: number) => {
  const s = Math.sin(seed * 127.1 + 311.7) * 43_758.5453
  return s - Math.floor(s)
}

/** Where the ball is under `play` at `time`, on the ground or in the air. */
export const ballAt = (play: Play, time: number): Vec3 => {
  const u = Math.max(0, time - play.since)
  switch (play._tag) {
    case "Open": {
      // Passed around midfield, starting from where the ball was.
      const x = 9 * Math.sin(0.21 * u) + 3 * Math.sin(0.53 * u)
      const z = 7 * Math.sin(0.17 * u) * Math.cos(0.4 * u)
      const k = smooth(u / 2)
      return [mix(play.from[0], x, k), ballRadius + dribble(u), mix(play.from[1], z, k)]
    }
    case "Attack": {
      // Carried towards the box over five seconds, then worked around its edge until the tests pass.
      const phase = hash(play.seed) * Math.PI * 2
      const run = smooth(u / 5)
      const x = mix(play.from[0], 33, run) + run * (4 * Math.sin(0.9 * u + phase) + 2)
      const z = mix(play.from[1], 0, run) + run * 9 * Math.sin(0.45 * u + phase * 0.7)
      return [x, ballRadius + dribble(u), z]
    }
    case "Shot": {
      const k = Math.min(1, u / shotFlight)
      const ease = 1 - (1 - k) * (1 - k)
      const [tx, tz] = play.target
      const height = 0.4 + 1.6 * hash(play.goal * 7 + 3)
      if (k < 1) {
        const y = ballRadius + mix(0, height, ease) + 2.2 * Math.sin(Math.PI * k)
        return [mix(play.from[0], tx, ease), y, mix(play.from[1], tz, ease)]
      }
      // In the net: it drops and settles against the back.
      const settle = smooth((u - shotFlight) / 0.4)
      return [tx + 0.3 * settle, mix(height + ballRadius, ballRadius, settle), tz]
    }
  }
}

const dribble = (u: number) => 0.12 * Math.abs(Math.sin(u * 5.5))

const ground = ([x, , z]: Vec3): Vec2 => [x, z]

// ─── Folding ───────────────────────────────────────────────────────────────────────────────────

// The next timed transition after `state.time`: a restart after a shot, a review's decision or its end.
const nextTransition = (state: State): number | undefined => {
  const times: Array<number> = []
  if (state.play._tag === "Shot") times.push(state.play.since + restartAfterShot)
  if (state.review !== undefined) times.push(state.review.since + decidedAfter, state.review.since + reviewLength)
  const after = times.filter((t) => t > state.time)
  return after.length === 0 ? undefined : Math.min(...after)
}

// Applies the timed transitions due at exactly `at`.
const transition = (state: State, at: number): State => {
  let next: State = { ...state, time: at }
  if (next.play._tag === "Shot" && next.play.since + restartAfterShot === at) {
    next = { ...next, play: { _tag: "Open", since: at, from: [0, 0] } }
  }
  const current = next.review
  if (current !== undefined) {
    if (current.since + decidedAfter === at) {
      next = {
        ...next,
        goals: next.goals.map((goal) => (goal.id === current.goal ? { ...goal, status: "disallowed" } : goal)),
      }
    }
    if (current.since + reviewLength === at) next = { ...next, review: undefined }
  }
  return next
}

/** The state at `time`, its timed transitions applied: a review decided, a restart after a shot. */
export const advance = (state: State, time: number): State => {
  let current = state
  for (;;) {
    const due = nextTransition(current)
    if (due === undefined || due > time) return time > current.time ? { ...current, time } : current
    current = transition(current, due)
  }
}

/** Folds one event in, at its time. An event that changes nothing, as a pass without an attack, is still the last one seen. */
export const apply = (before: State, event: Event): State => {
  const state = { ...advance(before, event.at), last: event }
  const at = event.at
  const here = ground(ballAt(state.play, at))
  switch (event.kind) {
    case "TestsStarted": {
      // A new attack, unless one is on. Goals not under review stand from here.
      const goals = state.goals.map((goal) =>
        goal.status === "provisional" && goal.id !== state.review?.goal
          ? { ...goal, status: "confirmed" as const }
          : goal,
      )
      if (state.play._tag === "Attack") return { ...state, goals }
      return {
        ...state,
        goals,
        attacks: state.attacks + 1,
        // From the centre spot when the ball is still in the net.
        play: { _tag: "Attack", since: at, from: state.play._tag === "Shot" ? [0, 0] : here, seed: state.attacks + 1 },
      }
    }
    case "TestsPassed": {
      // Only an attack scores, so a second pass, or one during a restart, adds no goal.
      if (state.play._tag !== "Attack") return state
      const id = state.goals.length + 1
      const z = (hash(id * 13 + state.play.seed) * 2 - 1) * (pitch.goalWidth / 2 - 0.6)
      return {
        ...state,
        goals: [...state.goals, { id, at, status: "provisional" }],
        play: { _tag: "Shot", since: at, from: here, target: [goalLine + 0.4, z], goal: id },
      }
    }
    case "TestDeleted": {
      // VAR looks at the latest goal that hasn't been decided, one review at a time.
      if (state.review !== undefined) return state
      const goal = state.goals.filter((candidate) => candidate.status === "provisional").at(-1)
      if (goal === undefined) return state
      return {
        ...state,
        review: { goal: goal.id, since: at, from: goal.at - review.before, to: goal.at + review.after },
      }
    }
  }
}

/** Puts events in the order the match takes them: by time, then by arrival. */
export const ordered = (events: ReadonlyArray<Event>) => [...events].sort((a, b) => a.at - b.at || a.seq - b.seq)

/** The match at `time` from every event received by then. */
export const at = (events: ReadonlyArray<Event>, time: number): State => {
  let state = kickoff
  for (const event of ordered(events)) {
    if (event.at > time) break
    state = apply(state, event)
  }
  return advance(state, time)
}

// ─── What a frame shows ────────────────────────────────────────────────────────────────────────

/** Which picture is on air: the live camera, or the replay from behind the goal. */
export type Feed = { readonly _tag: "Live" } | { readonly _tag: "Replay"; readonly time: number; readonly goal: number }

/** What the broadcast shows at `time`: the live match, or a replay of the goal under review at half speed. */
export const feedAt = (state: State): Feed => {
  const current = state.review
  if (current === undefined) return { _tag: "Live" }
  const into = state.time - current.since
  if (into < review.intro || into >= decidedAfter) return { _tag: "Live" }
  return { _tag: "Replay", time: current.from + (into - review.intro) * review.speed, goal: current.goal }
}

/** The banner the review puts on screen, and how far into it the broadcast is. */
export type Banner =
  | { readonly _tag: "None" }
  | { readonly _tag: "Goal"; readonly age: number }
  | { readonly _tag: "Checking"; readonly age: number }
  | { readonly _tag: "NoGoal"; readonly age: number }

export const bannerAt = (state: State): Banner => {
  const current = state.review
  if (current !== undefined) {
    const into = state.time - current.since
    return into < decidedAfter ? { _tag: "Checking", age: into } : { _tag: "NoGoal", age: into - decidedAfter }
  }
  const latest = state.goals.at(-1)
  if (latest !== undefined && latest.status !== "disallowed" && state.time - latest.at < 3) {
    return { _tag: "Goal", age: state.time - latest.at }
  }
  return { _tag: "None" }
}
