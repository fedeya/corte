import { Animation, Space } from "corte"
import type { Video } from "corte"
import { copiesAt, Heap } from "./crowd.ts"
import { clamp01, ease, easeOut, lerp, pop, Sky, WorldView } from "./look.ts"
import type { Part } from "./look.ts"
import { coral, cream, cubo, daylight, gold, lilac, lime, violet } from "./model.ts"
import { blink, Heart, Terminal, typedBy, typing } from "./terminal.ts"
import { forest, hills, meadow, Star } from "./versions.ts"
import { height, width } from "./timeline.ts"

// The way to stop it, and why not to: "delete the default cube", Cubo's eyes, "jk", a party,
// the crowd spelling the name, and the terminal once more.

const deleteText = "delete the default cube"
const deleteAt = 14
const deleteRate = 0.55
const deleteEnter = typedBy(deleteText, deleteAt, deleteRate) + 10
/** The frame the copies stop at: the count the terminal froze on. */
const frozenCount = copiesAt(180)

export const DeletePart: Part = (h, { frame }) => {
  const entered = frame >= deleteEnter
  return Terminal(h, {
    frame: entered ? deleteEnter + (frame - deleteEnter) * 0.35 : frame,
    icon: (h, box) => Heap(h, box, 120),
    // As "stop" left it, the count frozen; then the line that does stop it.
    lines: [
      { kind: "typed", text: "make it better" },
      {
        kind: "status",
        text: `Rendering… × ${Math.round(frozenCount).toLocaleString("en-US")}`,
        running: !entered,
        color: entered ? "#6E6585" : coral,
      },
      { kind: "typed", text: "stop" },
      { kind: "typed", text: "stop!!" },
      { kind: "typed", text: "please" },
      ...(entered
        ? [
            { kind: "typed" as const, text: deleteText },
            { kind: "status" as const, text: "Deleting the default cube…", running: true },
          ]
        : []),
    ],
    input: entered ? "" : typing(deleteText, frame, deleteAt, deleteRate),
    cursor: blink(frame, typedBy(deleteText, deleteAt, deleteRate)),
  })
}

// Cubo hears it. The whole crowd turns round, and looks at the camera.

const crowdBehind = Array.from({ length: 260 }, (_, index) => {
  const [column, row] = [index % 26, Math.floor(index / 26)]
  return {
    x: (column - 12.5) * 1.5 + (Animation.random(71, index) - 0.5) * 0.7,
    z: -3 - row * 1.6 + (Animation.random(72, index) - 0.5) * 0.7,
    delay: Animation.random(73, index) * 40,
  }
})

/** The crowd, each turned from away to the camera as `turn` runs from 0 to 1, a little late each. */
const crowd = (
  frame: number,
  start: number,
  options: { readonly happy?: boolean } = {},
): ReadonlyArray<Space.Thing | Space.Group> =>
  crowdBehind.map(({ x, z, delay }, index) => {
    const turn = ease((frame - start - delay) / 14)
    if (options.happy === true) {
      const jump = Math.abs(Math.sin(((frame + delay * 3) / 9) * Math.PI)) * 0.6
      return cubo({
        position: [x, 0, z],
        hop: jump,
        heading: (Animation.random(74, index) - 0.5) * 30,
        eyes: "happy",
        cheer: 1,
        wavePhase: frame / 8 + index,
        squash: 1 + jump * 0.08,
      })
    }
    return { mesh: "tiny", position: [x, 0, z], rotation: [0, lerp(180, 0, turn), 0], color: "#FFFFFF" }
  })

const dusk: Space.Light = {
  direction: [-0.4, 0.9, 1.1],
  color: "#D9DDF5",
  ambient: 0.55,
  sky: "#C9CDEE",
  ground: "#B9C7A8",
  shadow: { softness: 0.08 },
}

export const Eyes: Part = (h, { frame }) => {
  const turn = ease((frame - 12) / 26)
  const big = pop((frame - 46) / 10)
  const tremble = frame > 60 ? Math.sin(frame * 2.1) * 0.006 : 0
  const gulp = frame > 100 && frame < 112 ? Math.sin(((frame - 100) / 12) * Math.PI) * 0.05 : 0
  const tear = clamp01((frame - 118) / 50)
  const distance = lerp(3.4, 2.5, ease(frame / 180))
  // In focus on its face, half a unit in front of its middle.
  const camera: Space.Camera = {
    position: [0.15, 1.05, distance],
    target: [0, 0.95, 0],
    projection: { kind: "perspective", fov: 30 },
    focus: { distance: distance - 0.5, blur: 0.03 },
  }
  return h.group.children(
    Sky(h, "#9FA6D8", "#D4D2EE"),
    WorldView(h, {
      camera,
      samples: 2,
      light: dusk,
      fog: { color: "#D4D2EE", near: 10, far: 40 },
      occlusion: { radius: 0.35, strength: 0.8 },
      things: [
        meadow,
        ...hills,
        ...forest.filter(({ position = [0, 0, 0] }) => position[2] < -6),
        ...crowd(frame, 30),
        cubo({
          position: [tremble, 0, 0],
          heading: lerp(170, 0, turn),
          eyes: big > 0 ? "big" : "dots",
          grown: { eyes: big > 0 ? big : 1 },
          squash: 1 - gulp,
          gaze: [0, 0.3 * big],
        }),
        ...(tear > 0 && tear < 1
          ? [
              {
                mesh: "shine",
                position: [-0.27, lerp(0.86, 0.5, easeOut(tear)), 0.54],
                scale: [0.075, 0.1, 0.05],
                color: "#8FD3FF",
              } satisfies Space.Thing,
            ]
          : []),
      ],
    }),
    // The sky darkens round the edge as it sinks in.
    h.rect.geometry({ x: 0, y: 0, width, height }).style({
      opacity: clamp01((frame - 40) / 60) * 0.6,
      fill: {
        kind: "radial",
        center: { x: width / 2, y: height * 0.55 },
        radius: width * 0.6,
        stops: [
          { offset: 0.5, color: "#000000", opacity: 0 },
          { offset: 1, color: "#1A1530", opacity: 1 },
        ],
      },
    }),
  )
}

// "jk": it isn't going anywhere.

const jkText = "jk. let's make a movie together"
const jkAt = 26
const jkRate = 0.75
const jkEnter = typedBy(jkText, jkAt, jkRate) + 12

/** Cubo in the terminal's icon, its eyes as they are, a heart over it when it's happy. */
const Portrait = (
  h: Video.H,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  frame: number,
  mood: "big" | "happy",
) =>
  h.group.children(
    WorldView(
      h,
      {
        camera: { position: [0.6, 1.4, 4.4], target: [0, 0.8, 0], projection: { kind: "perspective", fov: 26 } },
        samples: 2,
        light: { direction: [-0.5, 1, 1.2], ambient: 0.55, sky: "#EEF0FF", ground: "#FFEBD2" },
        things: [
          cubo({
            heading: 10,
            eyes: mood,
            cheer: mood === "happy" ? 1 : 0,
            wavePhase: frame / 8,
            hop: mood === "happy" ? Math.abs(Math.sin((frame / 10) * Math.PI)) * 0.15 : 0,
          }),
        ],
      },
      box,
    ),
    ...(mood === "happy"
      ? [Heart(h, box.x + box.width * 0.5, box.y + 22 - Math.abs(Math.sin((frame / 10) * Math.PI)) * 8, 46, "#FF5C8A")]
      : []),
  )

export const Jk: Part = (h, { frame }) => {
  const entered = frame >= jkEnter
  const interrupted = frame >= 12
  const zoom = ease((frame - 92) / 28)
  const screen = Terminal(h, {
    frame,
    icon: (h, box) => Portrait(h, box, frame, entered ? "happy" : "big"),
    lines: [
      { kind: "typed", text: deleteText },
      interrupted
        ? { kind: "note", text: "Interrupted", color: "#6E6585" }
        : { kind: "status", text: "Deleting the default cube…", running: true },
      ...(entered ? [{ kind: "typed" as const, text: jkText }] : []),
    ],
    input: entered ? "" : typing(jkText, frame, jkAt, jkRate),
    cursor: blink(frame, typedBy(jkText, jkAt, jkRate)),
  })
  // A heart after the line, once it's typed.
  const typedWidth = jkText.length * 52 * 0.6
  const heartShown = !entered && frame >= typedBy(jkText, jkAt, jkRate) + 2
  return h.group
    .opacity(1 - clamp01((frame - 108) / 12))
    .children(
      h.group
        .transform({ scale: lerp(1, 9, zoom ** 2), origin: { x: 270, y: 220 } })
        .children(
          screen,
          ...(heartShown
            ? [
                Heart(
                  h,
                  150 + 52 * 1.2 + typedWidth + 70,
                  400 + 120 + 2 * 84 + 90 - 18,
                  40 * pop((frame - typedBy(jkText, jkAt, jkRate) - 2) / 8),
                  "#FF5C8A",
                ),
              ]
            : []),
        ),
    )
}

// The party: everyone jumps, and confetti falls, blurred by its own speed.

const confettiColors = [lime, coral, lilac, gold, cream, violet, "#5CD3FF"] as const
const confetti = (time: number): ReadonlyArray<Space.Thing> =>
  Array.from({ length: 420 }, (_, index) => {
    const fall = (time + Animation.random(81, index) * 160) * (0.05 + Animation.random(82, index) * 0.03)
    const y = 9 - (fall % 10)
    return {
      mesh: "confetti",
      position: [
        (Animation.random(83, index) - 0.5) * 20 + Math.sin(time / 14 + index) * 0.4,
        y,
        1.5 - Animation.random(84, index) * 14,
      ],
      rotation: [
        time * (4 + Animation.random(85, index) * 9) + index * 40,
        time * 3 + index * 17,
        time * (5 + Animation.random(86, index) * 6),
      ],
      color: confettiColors[index % confettiColors.length] ?? lime,
      shadow: false,
    }
  })

/** The party at `time`, its crowd round Cubo, the camera circling them. */
const at = (time: number): Space.World => {
  const orbit = (time / 120) * 40 - 20
  const camera: Space.Camera = {
    position: [Math.sin((orbit * Math.PI) / 180) * 6.2, 1.3 + time * 0.004, Math.cos((orbit * Math.PI) / 180) * 6.2],
    target: [0, 1.1, -2],
    projection: { kind: "perspective", fov: 38 },
  }
  const jump = Math.abs(Math.sin((time / 9) * Math.PI)) * 0.7
  return {
    camera,
    samples: 1,
    light: daylight,
    fog: { color: "#E8E4FB", near: 12, far: 40 },
    things: [
      meadow,
      ...hills,
      ...forest.filter(({ position = [0, 0, 0] }) => position[2] < -8),
      ...crowd(time, 0, { happy: true }).slice(0, 130),
      cubo({
        position: [0, 0, 1],
        hop: jump,
        eyes: "happy",
        cheer: 1,
        wavePhase: time / 6,
        squash: 1 + (jump < 0.1 ? -0.1 : 0.05),
      }),
      ...confetti(time),
    ],
  }
}

export const Party: Part = (h, { frame }) => {
  return h.group.children(
    Sky(h, "#B9C8FF", "#E8E4FB"),
    WorldView(
      h,
      Space.shutter({ samples: 6, open: 0.45 }, (offset) => at(frame + offset)),
    ),
  )
}

// From above, they line up into the name.

const letters = new Map<string, ReadonlyArray<string>>([
  ["c", [".....", ".....", ".###.", "#....", "#....", "#....", ".###."]],
  ["o", [".....", ".....", ".###.", "#...#", "#...#", "#...#", ".###."]],
  ["r", [".....", ".....", "#.##.", "##..#", "#....", "#....", "#...."]],
  ["t", ["..#..", "..#..", "#####", "..#..", "..#..", "..#..", "...##"]],
  ["e", [".....", ".....", ".###.", "#...#", "#####", "#....", ".###."]],
])
const pitch = 1.15
/** Where every Cubo of the word stands: two by two a pixel of a letter. */
const word = Animation.graphemes("corte").flatMap((letter, index) =>
  (letters.get(letter) ?? []).flatMap((row, y) =>
    Array.from(row).flatMap((cell, x) =>
      cell === "#"
        ? [0, 1].flatMap((dy) =>
            [0, 1].map((dx) => [((index * 6 + x) * 2 + dx - 28.5) * pitch, ((y - 2) * 2 + dy - 4.5) * pitch] as const),
          )
        : [],
    ),
  ),
)

export const Aerial: Part = (h, { frame }) => {
  const camera: Space.Camera = {
    position: [0, 60, 0.001],
    target: [0, 0, 0],
    up: [0, 0, -1],
    projection: { kind: "orthographic", height: lerp(44, 49, ease(frame / 180)) },
  }
  const things = word.map(([x, z], index): Space.Thing => {
    const from = [(Animation.random(91, index) - 0.5) * 70, (Animation.random(92, index) - 0.5) * 40] as const
    const arrive = ease((frame - 6 - Animation.random(93, index) * 50) / 46)
    const wave = frame > 120 ? Math.max(0, Math.sin(((frame - 120) / 10) * Math.PI - x * 0.08)) * 0.8 : 0
    return {
      mesh: "standing",
      position: [lerp(from[0], x, arrive), 0.42 + wave, lerp(from[1], z, arrive)],
      rotation: [-90, 0, (1 - arrive) * (Animation.random(94, index) - 0.5) * 200],
      color: "#FFFFFF",
    }
  })
  return h.group.children(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#F6E7C8" }),
    WorldView(h, {
      camera,
      samples: 2,
      light: { ...daylight, direction: [-0.6, 1.3, -0.5], shadow: { softness: 0.05 } },
      things: [{ mesh: "floor", rotation: [-90, 0, 0], scale: 4, color: "#F6E7C8", shadow: false }, ...things],
    }),
  )
}

// The end: the terminal, Cubo happy in its icon, and the name.

export const End: Part = (h, { frame }) => {
  const card = ease((frame - 70) / 24)
  const out = clamp01((frame - 160) / 20)
  return h.group.opacity(1 - out).children(
    h.group.opacity(1 - card).children(
      Terminal(h, {
        frame,
        icon: (h, box) => Portrait(h, box, frame, "happy"),
        lines: [
          { kind: "typed", text: jkText },
          { kind: "status", text: "Rendering together…", running: true, color: lime },
        ],
        input: "",
        cursor: blink(frame, 0),
      }),
    ),
    h.group
      .opacity(card)
      .translateBy({ x: 0, y: 30 * (1 - card) })
      .children(
        h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: "#0E0C14" }),
        Portrait(h, { x: width / 2 - 200, y: 150, width: 400, height: 400 }, frame, "happy"),
        h.label
          .geometry({ x: width / 2, y: 700 })
          .style({ fontSize: 150, family: "Black", fill: cream, anchor: "middle" })
          .children("corte"),
        h.label
          .geometry({ x: width / 2, y: 800 })
          .style({ fontSize: 46, family: "Body", fill: "#8E86A3", anchor: "middle" })
          .children("videos in TypeScript. ", h.span.style({ fill: lime }).children("now in 3D.")),
        ...(frame > 110 ? [Star(h, width / 2 + 330, 560, 34 * pop((frame - 110) / 10), lime)] : []),
      ),
  )
}
