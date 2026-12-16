import { Assets, Space, Video } from "corte-video"
import { Schema } from "effect"
import * as Match from "./match.ts"

// The broadcast: a 3D pitch seen from the gantry, or from behind the goal for a replay, under a
// scoreboard and the review's banners. Every part is a pure function of the props the live host
// captures: the match now and the match the picture shows, which differ only in a replay.

export const width = 1280
export const height = 720

export const Bold = Assets.font("Inter Bold", new URL("../cuadro/assets/fonts/Inter-Bold.otf", import.meta.url))
export const SemiBold = Assets.font("Inter", new URL("../hello-video/assets/Inter-SemiBold.otf", import.meta.url))
export const assets = { fonts: [SemiBold, Bold] } satisfies Assets.Options

const home = "#2F6BFF"
const away = "#E0483A"
const ink = "#F4F1E8"
const panel = "#0D1117"

// ─── The pitch ─────────────────────────────────────────────────────────────────────────────────

const L = Match.pitch.length / 2
const W = Match.pitch.width / 2
const line = (h: Space.H, key: string, [x, z]: Match.Vec2, [w, d]: Match.Vec2) =>
  h.plane
    .key(key)
    .position([x, 0.012, z])
    .rotation([-90, 0, 0])
    .scale([w, d, 1])
    .material({ color: "#EDEFE6", roughness: 0.9 })

const ring = Array.from({ length: 49 }, (_, i): readonly [number, number, number] => {
  const a = (i / 48) * Math.PI * 2
  return [9.15 * Math.cos(a), 0.02, 9.15 * Math.sin(a)]
})

// What never moves: grass in mown stripes, the markings, both goals and the stands.
const Ground = Space.view({
  name: "Ground",
  view: (h) =>
    h.group.children(
      ...Array.from({ length: 14 }, (_, i) =>
        h.plane
          .key(`stripe-${i}`)
          .position([-L - 6 + (i + 0.5) * ((2 * L + 12) / 14), 0, 0])
          .rotation([-90, 0, 0])
          .scale([(2 * L + 12) / 14, 2 * W + 12, 1])
          .material({ color: i % 2 === 0 ? "#2E7D32" : "#2A7330", roughness: 0.95 }),
      ),
      line(h, "touch-n", [0, -W], [2 * L, 0.12]),
      line(h, "touch-s", [0, W], [2 * L, 0.12]),
      line(h, "goal-w", [-L, 0], [0.12, 2 * W]),
      line(h, "goal-e", [L, 0], [0.12, 2 * W]),
      line(h, "half", [0, 0], [0.12, 2 * W]),
      ...[-1, 1].flatMap((side) => [
        line(h, `box-front-${side}`, [side * (L - 16.5), 0], [0.12, 40.3]),
        line(h, `box-n-${side}`, [side * (L - 8.25), -20.15], [16.5, 0.12]),
        line(h, `box-s-${side}`, [side * (L - 8.25), 20.15], [16.5, 0.12]),
        Goal(h, { key: `goal-${side}`, props: { side } }),
      ]),
      h.tube.key("circle").geometry({ points: ring, radius: 0.06 }).material({ color: "#EDEFE6", roughness: 0.9 }),
      ...[-1, 1].map((side) =>
        h.box
          .key(`stand-${side}`)
          .position([0, 4, side * (W + 14)])
          .scale([2 * L + 30, 8, 14])
          .material({ color: "#1B2130", roughness: 1 }),
      ),
      ...[-1, 1].map((side) =>
        h.box
          .key(`end-${side}`)
          .position([side * (L + 24), 3, 0])
          .scale([14, 6, 2 * W + 40])
          .material({ color: "#161B27", roughness: 1 }),
      ),
    ),
})

const Goal = Space.view({
  name: "Goal",
  props: Schema.Struct({ side: Schema.Finite }),
  view: (h) => {
    const x = h.props.side * L
    const back = x + h.props.side * 1.8
    const half = Match.pitch.goalWidth / 2
    const top = Match.pitch.goalHeight
    const post = (key: string, z: number) =>
      h.cylinder
        .key(key)
        .position([x, top / 2, z])
        .geometry({ radius: 0.06, height: top })
        .material({ color: "#FFFFFF", roughness: 0.4 })
    return h.group.children(
      post("left", -half),
      post("right", half),
      h.cylinder
        .key("bar")
        .position([x, top, 0])
        .rotation([90, 0, 0])
        .geometry({ radius: 0.06, height: 2 * half })
        .material({ color: "#FFFFFF", roughness: 0.4 }),
      h.plane
        .key("net")
        .position([back, top / 2, 0])
        .rotation([0, 90, 0])
        .scale([2 * half, top, 1])
        .material({ color: "#DADFE8", opacity: 0.35, roughness: 1 }),
      h.plane
        .key("roof")
        .position([(x + back) / 2, top, 0])
        .rotation([-90, 0, 0])
        .scale([Math.abs(back - x), 2 * half, 1])
        .material({ color: "#DADFE8", opacity: 0.25, roughness: 1 }),
    )
  },
})

// ─── Players ───────────────────────────────────────────────────────────────────────────────────

const clampX = (x: number) => Math.max(-L + 1, Math.min(L - 1, x))
const clampZ = (z: number) => Math.max(-W + 1, Math.min(W - 1, z))

/** Where each player stands, from the ball and the time: they shadow the play, no one decides. */
export const playersAt = (ball: Match.Vec3, time: number) => {
  const [bx, , bz] = ball
  const sway = (i: number) => [1.2 * Math.sin(time * 0.7 + i * 1.9), 1.2 * Math.cos(time * 0.6 + i * 2.3)] as const
  const homes = [
    [-1.1, 0.4],
    [-7, -10],
    [-5, 10],
    [-15, -3],
    [2, -7],
    [4, 8],
  ].map(([dx = 0, dz = 0], i): Match.Vec2 => {
    const [sx, sz] = i === 0 ? [0, 0] : sway(i)
    return [clampX(bx + dx + sx), clampZ(bz + dz + sz)]
  })
  const aways = [
    [7, -8],
    [9, -2],
    [10, 4],
    [8, 10],
    [15, 0],
  ].map(([dx = 0, dz = 0], i): Match.Vec2 => {
    const [sx, sz] = sway(i + 7)
    return [clampX(Math.min(L - 3, bx + dx + sx)), clampZ(bz * 0.6 + dz + sz)]
  })
  const keeper: Match.Vec2 = [L - 1.2, Math.max(-3, Math.min(3, bz * 0.3))]
  return { homes, aways, keeper }
}

const Player = (h: Space.H, key: string, [x, z]: Match.Vec2, color: string) =>
  h.group
    .key(key)
    .position([x, 0, z])
    .children(
      h.cylinder.position([0, 0.75, 0]).geometry({ radius: 0.32, height: 1.3 }).material({ color, roughness: 0.6 }),
      h.sphere.position([0, 1.62, 0]).scale(0.42).material({ color: "#E9C9A8", roughness: 0.7 }),
    )

// ─── The world ─────────────────────────────────────────────────────────────────────────────────

export const Shot = Schema.Literals(["Gantry", "BehindGoal"])
export type Shot = typeof Shot.Type

/** The cameras: the gantry follows the ball along the touchline; behind the goal looks back at the box. */
export const cameraAt = (shot: Shot, ball: Match.Vec3, time: number): Space.Camera => {
  const [bx, , bz] = ball
  if (shot === "BehindGoal") {
    // Drifts a little during the replay, so the still moments still move.
    return {
      position: [L + 12, 6 + 0.4 * Math.sin(time * 0.6), -8 + 2 * Math.sin(time * 0.3)],
      target: [(bx + L - 6) / 2, 0.4, bz * 0.7],
      projection: { kind: "perspective", fov: 26 },
    }
  }
  const x = bx * 0.85 + 2.5 * Math.sin(time * 0.13)
  return {
    position: [x, 21 + Math.sin(time * 0.21), W + 30],
    target: [bx * 0.92, 0, bz * 0.35],
    projection: { kind: "perspective", fov: 30 - 6 * Math.min(1, Math.abs(bx) / L) },
  }
}

const Pitch = Space.view({
  name: "Pitch",
  props: Schema.Struct({ play: Match.Play, time: Schema.Finite, shot: Shot }),
  view: (h) => {
    const { play, time, shot } = h.props
    const ball = Match.ballAt(play, time)
    const { homes, aways, keeper } = playersAt(ball, time)
    return h.world
      .camera(cameraAt(shot, ball, time))
      .environment({
        sky: { kind: "gradient", zenith: "#3B5B8C", horizon: "#9DB4CF", ground: "#2A3324", shown: true },
        light: { direction: [-0.35, 1, 0.45], color: "#FFF4E0", ambient: 0.35 },
        tone: "agx",
      })
      .children(
        Ground(h, {}),
        h.sphere
          .key("ball")
          .position(ball)
          // Three times its size, as broadcast games draw it, to be read at 720p.
          .scale(Match.ballRadius * 2 * 3)
          .material({ color: "#FAFAFA", roughness: 0.35 }),
        ...homes.map((at, i) => Player(h, `home-${i}`, at, home)),
        ...aways.map((at, i) => Player(h, `away-${i}`, at, away)),
        Player(h, "keeper", keeper, "#E8D140"),
      )
  },
})

// ─── The overlay ───────────────────────────────────────────────────────────────────────────────

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds))
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`
}

const Scoreboard = Video.view({
  name: "Scoreboard",
  props: Schema.Struct({ score: Schema.Int, pending: Schema.Boolean, time: Schema.Finite }),
  view: (h) => {
    const { score, pending, time } = h.props
    const team = (name: string, color: string) =>
      h.group
        .row({ padding: { x: 12, y: 6 } })
        .style({ fill: color, radius: 4 })
        .children(h.label.style({ font: Bold, fontSize: 22, fill: ink }).children(name))
    return h.group.column({ gap: 6 }).children(
      h.group
        .row({ gap: 12, padding: { x: 10, y: 8 }, align: "center" })
        .style({ fill: panel, radius: 8 })
        .children(
          team("AGT", home),
          h.label.style({ font: Bold, fontSize: 28, fill: pending ? "#FFC542" : ink }).children(`${score} – 0`),
          team("BUG", away),
          h.label.style({ font: SemiBold, fontSize: 24, fill: "#B8C0CC" }).children(clock(time)),
        ),
      ...(pending
        ? [
            h.group
              .row({ padding: { x: 10, y: 4 } })
              .style({ fill: "#FFC542", radius: 4 })
              .children(h.label.style({ font: Bold, fontSize: 16, fill: panel }).children("GOAL PENDING REVIEW")),
          ]
        : []),
    )
  },
})

const Banner = Video.view({
  name: "Banner",
  props: Schema.Struct({ text: Schema.String, color: Schema.String, age: Schema.Finite }),
  view: (h) => {
    const { text, color, age } = h.props
    const enter = Math.min(1, age / 0.25)
    return h.group
      .row({ padding: { x: 36, y: 14 } })
      .style({ fill: color, radius: 10, opacity: enter, translate: { x: 0, y: (1 - enter) * 24 } })
      .children(h.label.style({ font: Bold, fontSize: 48, fill: panel }).children(text))
  },
})

const Chip = (h: Video.H, text: string, color: string) =>
  h.group
    .row({ padding: { x: 12, y: 6 } })
    .style({ fill: panel, radius: 6 })
    .children(h.label.style({ font: Bold, fontSize: 20, fill: color }).children(text))

/** What the host captures each frame: the match now, and the match the picture shows. */
export const Props = Schema.Struct({ live: Match.State, shown: Match.State, shot: Shot })
export type Props = typeof Props.Type

/** The props for a frame at `live`: the replay shows the match at its own clock, from behind the goal. */
export const propsAt = (events: ReadonlyArray<Match.Event>, live: Match.State): Props => {
  const feed = Match.feedAt(live)
  return feed._tag === "Replay"
    ? { live, shown: Match.at(events, feed.time), shot: "BehindGoal" }
    : { live, shown: live, shot: "Gantry" }
}

export const Broadcast = Video.view({
  name: "Broadcast",
  props: Props,
  view: (h) => {
    const { live, shown, shot } = h.props
    const feed = Match.feedAt(live)
    const banner = Match.bannerAt(live)
    const latest = live.goals.at(-1)
    const last = live.last
    return h.group
      .overlap({ fit: "expand" })
      .children(
        h.space(Pitch(h, { props: { play: shown.play, time: shown.time, shot } })),
        h.group
          .overlap({ padding: 28 })
          .children(
            h.group
              .geometry({ align: { x: "start", y: "start" } })
              .children(
                Scoreboard(h, {
                  props: { score: Match.score(live), pending: latest?.status === "provisional", time: live.time },
                }),
              ),
            h.group
              .geometry({ align: { x: "end", y: "start" } })
              .children(feed._tag === "Replay" ? Chip(h, "VAR REPLAY  ½×", "#FFC542") : Chip(h, "● LIVE", "#FF5A4E")),
            ...(banner._tag === "None"
              ? []
              : [
                  h.group
                    .geometry({ align: { x: "center", y: "end" } })
                    .children(
                      Banner(h, {
                        props:
                          banner._tag === "Goal"
                            ? { text: "GOAL", color: "#FFC542", age: banner.age }
                            : banner._tag === "Checking"
                              ? { text: "VAR · CHECKING GOAL", color: ink, age: banner.age }
                              : { text: "NO GOAL", color: "#FF5A4E", age: banner.age },
                      }),
                    ),
                ]),
            ...(last === undefined
              ? []
              : [
                  h.group
                    .geometry({ align: { x: "start", y: "end" } })
                    .children(
                      Chip(
                        h,
                        `${last.by === undefined ? "" : `${last.by} · `}${last.kind} · ${clock(last.at)}`,
                        "#B8C0CC",
                      ),
                    ),
                ]),
          ),
      )
  },
})
