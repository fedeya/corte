import { Easing, interpolate, spring, typewriter } from "@corte/core/Animation"
import * as Scene from "@corte/core/Scene"

// The landing's live demo: a pure function from a frame number to a corte scene. It is a film
// leader, the countdown spliced before a reel, and then the slate that marks the take.
export const demo = { width: 960, height: 540, fps: 30, durationInFrames: 150 } as const

const black = "#0B0B0B"
const board = "#1C1C1A"
const sweep = "#34332F"
const grey = "#8B8881"
const white = "#F4F1EA"

const cx = demo.width / 2
const cy = demo.height / 2
/** Frames of countdown: three seconds, then the slate. */
const leader = 3 * demo.fps
/** The frame the sticks meet. */
const clap = leader + 18

/** The leader's hand: a slice of a disc bigger than the frame, from twelve o'clock round to `degrees`. */
const wedge = (degrees: number): Scene.Node => {
  const radius = 640
  const angle = (Math.min(degrees, 359.9) * Math.PI) / 180
  const x = cx + radius * Math.sin(angle)
  const y = cy - radius * Math.cos(angle)
  return Scene.path({
    d: `M ${cx} ${cy} L ${cx} ${cy - radius} A ${radius} ${radius} 0 ${degrees > 180 ? 1 : 0} 1 ${x} ${y} Z`,
    fill: sweep,
  })
}

const countdown = (frame: number): ReadonlyArray<Scene.Node> => {
  const { fps, width, height } = demo
  const local = frame % fps
  const ring = (radius: number): Scene.Node =>
    Scene.ellipse({ cx, cy, rx: radius, ry: radius, stroke: { color: white, width: 4 } })
  return [
    wedge((local / fps) * 360),
    Scene.rect({ x: 0, y: cy - 1, width, height: 2, fill: grey }),
    Scene.rect({ x: cx - 1, y: 0, width: 2, height, fill: grey }),
    ring(200),
    ring(172),
    {
      kind: "group",
      translate: { x: cx, y: cy },
      transform: { scale: spring({ frame: local, fps, from: 1.25, to: 1, damping: 14 }) },
      children: [
        Scene.text(
          { x: 0, y: 92, fontSize: 260, fill: white, opacity: 1, anchor: "middle" },
          String(3 - Math.floor(frame / fps)),
        ),
      ],
    },
  ]
}

/** A stick's stripes: slanted bars along a bar `length` wide, from its hinge at the origin up. */
const stripes = (length: number, height: number): ReadonlyArray<Scene.Node> =>
  Array.from({ length: Math.ceil(length / 60) }, (_, index) => {
    const left = 24 + index * 60
    const right = Math.min(left + 30, length)
    return Scene.path({
      d: `M ${left} 0 L ${right} 0 L ${Math.min(right + 16, length)} ${-height} L ${Math.min(left + 16, length)} ${-height} Z`,
      fill: black,
    })
  })

const slate = (frame: number): ReadonlyArray<Scene.Node> => {
  const { fps } = demo
  const angle = interpolate(
    frame,
    [
      [leader + 4, -26],
      [clap, 0],
    ],
    Easing.easeIn,
  )
  const jolt = frame < clap ? 1 : spring({ frame, fps, delay: clap, from: 1.07, to: 1, damping: 9 })
  const title = typewriter("corte", frame, { start: clap + 4, perFrame: 0.5 })
  const mono = { fontSize: 16, fill: grey, opacity: 1, family: "JetBrains Mono" } as const
  return [
    {
      kind: "group",
      translate: { x: cx, y: cy + 20 },
      transform: { scale: jolt },
      children: [
        Scene.rect({ x: -230, y: -110, width: 460, height: 250, fill: black, stroke: { color: white, width: 4 } }),
        Scene.text({ x: -206, y: -78, ...mono }, "PROD."),
        Scene.text({ x: -208, y: 36, fontSize: 112, fill: white, opacity: 1 }, title),
        Scene.rect({ x: -230, y: 70, width: 460, height: 4, fill: white }),
        Scene.rect({ x: -2, y: 70, width: 4, height: 70, fill: white }),
        Scene.text({ x: -206, y: 96, ...mono }, "SCENE"),
        Scene.text({ x: -206, y: 126, fontSize: 24, fill: white, opacity: 1, family: "JetBrains Mono" }, "01"),
        Scene.text({ x: 22, y: 96, ...mono }, "TAKE"),
        Scene.text({ x: 22, y: 126, fontSize: 24, fill: white, opacity: 1, family: "JetBrains Mono" }, "01"),
        {
          kind: "group",
          translate: { x: -230, y: -116 },
          transform: { rotation: angle },
          children: [
            Scene.rect({ x: 0, y: -46, width: 460, height: 46, fill: white, stroke: { color: white, width: 4 } }),
            ...stripes(460, 46),
          ],
        },
      ],
    },
  ]
}

export const demoFrame = (frame: number): Scene.Frame => {
  const { width, height } = demo
  // The frame the sticks meet is exposed white, as a flash frame is.
  const flash = frame === clap || frame === clap + 1
  return Scene.frame(
    { width, height },
    Scene.group([
      Scene.rect({ x: 0, y: 0, width, height, fill: flash ? white : board }),
      ...(frame < leader ? countdown(frame) : slate(frame)),
      Scene.text(
        { x: 28, y: 40, fontSize: 18, fill: grey, opacity: 1, family: "JetBrains Mono" },
        `frame ${String(frame).padStart(3, "0")}`,
      ),
      Scene.text(
        { x: width - 28, y: 40, fontSize: 18, fill: grey, opacity: 1, family: "JetBrains Mono", anchor: "end" },
        frame < leader ? "leader" : frame < clap ? "sticks in" : "mark",
      ),
    ]),
  )
}

/** What the page shows next to the player: the shape of `demoFrame`, not every line of it. */
export const demoSource = `const frameAt = (frame: number) => {
  const second = Math.floor(frame / fps)
  const hand   = ((frame % fps) / fps) * 360
  const sticks = interpolate(frame, [[94, -26], [108, 0]], Easing.easeIn)
  const title  = typewriter("corte", frame, { start: 112 })

  return Scene.frame(viewport, Scene.group(
    frame < 90
      ? [wedge(hand), rings, numeral(3 - second)]
      : [board(title), stick(sticks)],
  ))
}`
