import { Easing, interpolate, spring, typewriter } from "@corte/core/Animation"
import * as Scene from "@corte/core/Scene"

// The landing's live demo: a pure function from a frame number to a corte scene.
export const demo = { width: 960, height: 540, fps: 30, durationInFrames: 150 } as const

const ink = "#141222"
const white = "#FFFAED"
const lime = "#DCFF47"
const lilac = "#CCB7FF"
const orange = "#FF6443"

const card = (x: number, y: number, scale: number, rotation: number, label: string, accent: string): Scene.Node => ({
  kind: "group",
  translate: { x, y },
  transform: { scale: Math.max(0.001, scale), rotation },
  children: [
    Scene.rect({ x: -207, y: -82, width: 414, height: 170, radius: 12, fill: "#0B0A14", opacity: 0.6 }),
    Scene.rect({ x: -217, y: -92, width: 414, height: 170, radius: 12, fill: accent }),
    Scene.rect({ x: -212, y: -87, width: 404, height: 152, radius: 9, fill: white }),
    Scene.ellipse({ cx: -186, cy: -60, rx: 6, ry: 6, fill: accent }),
    Scene.text({ x: -170, y: -53, fontSize: 18, fill: ink, opacity: 1, family: "JetBrains Mono" }, "TITLE CARD"),
    Scene.text({ x: -188, y: 32, fontSize: 46, fill: ink, opacity: 1 }, label),
  ],
})

const streaks = (x: number, y: number, power: number): ReadonlyArray<Scene.Node> =>
  power <= 0
    ? []
    : Array.from({ length: 7 }, (_, index) =>
        Scene.rect({
          x: x - 260 - index * 46,
          y: y - 54 + index * 18,
          width: (30 + index * 22) * power,
          height: 4,
          radius: 2,
          fill: index % 2 === 0 ? lilac : orange,
        }),
      )

export const demoFrame = (frame: number): Scene.Frame => {
  const { width, height, fps } = demo
  const enter = spring({ frame, fps, damping: 11 })
  const label = typewriter("HELLO, WORLD.", frame, { start: 12, perFrame: 0.5 })
  const shake = frame >= 50 && frame < 64 ? Math.sin(frame * 2.4) * 6 * ((frame - 50) / 14) : 0
  const launch = interpolate(
    frame,
    [
      [64, 0],
      [84, 1],
    ],
    Easing.easeIn,
  )
  const back = interpolate(
    frame,
    [
      [96, 0],
      [118, 1],
    ],
    Easing.backOut,
  )
  const pop = frame >= 124 ? spring({ frame, fps, delay: 124, from: 1, to: 1.25, damping: 7 }) : 1
  const returning = frame >= 96
  const x = returning
    ? interpolate(
        frame,
        [
          [96, -500],
          [118, width / 2],
        ],
        Easing.backOut,
      )
    : width / 2 + shake + 1300 * launch
  const y = height / 2 - (returning ? 0 : 30 * launch)
  const tilt = returning ? -12 * (1 - back) : -12 * launch + shake * 0.4
  const trail = returning ? 1 - back : launch
  const accent = frame >= 124 ? lime : lilac
  const step = Math.floor(frame / 2)
  return Scene.frame(
    { width, height },
    Scene.group([
      Scene.rect({
        x: 0,
        y: 0,
        width,
        height,
        radius: 0,
        fill: {
          kind: "linear",
          from: { x: 0, y: 0 },
          to: { x: width, y: height },
          stops: [
            { offset: 0, color: "#1D1A30" },
            { offset: 1, color: "#141222" },
          ],
        },
      }),
      ...Array.from({ length: 24 }, (_, index) =>
        Scene.rect({
          x: ((((index * 397 - step * (6 + (index % 5))) % (width + 80)) + width + 80) % (width + 80)) - 40,
          y: 40 + ((index * 131) % 460),
          width: 8 + (index % 4) * 10,
          height: 2,
          radius: 1,
          fill: index % 6 === 0 ? orange : "#3A3557",
        }),
      ),
      ...streaks(x, y, trail),
      card(x, y, 0.3 + 0.7 * enter * pop, tilt, label, accent),
      Scene.rect({
        x: width / 2 - 150,
        y: height - 64,
        width: 300,
        height: 40,
        radius: 20,
        fill: {
          kind: "radial",
          center: { x: width / 2, y: height - 44 },
          radius: 150,
          radiusY: 20,
          stops: [
            { offset: 0, color: "#000000", opacity: 0.35 },
            { offset: 1, color: "#000000", opacity: 0 },
          ],
        },
      }),
      Scene.text(
        { x: 28, y: 40, fontSize: 18, fill: lilac, opacity: 1, family: "JetBrains Mono" },
        `frame ${String(frame).padStart(3, "0")}`,
      ),
      Scene.text(
        { x: width - 28, y: 40, fontSize: 18, fill: "#8E86A3", opacity: 1, family: "JetBrains Mono", anchor: "end" },
        frame < 50 ? "the brief" : frame < 96 ? "space = Infinity" : frame < 124 ? "undo" : "make it pop",
      ),
    ]),
  )
}

/** What the page shows next to the player: the shape of `demoFrame`, not every line of it. */
export const demoSource = `const frameAt = (frame: number) => {
  const enter  = spring({ frame, fps, damping: 11 })
  const label  = typewriter("HELLO, WORLD.", frame, { start: 12 })
  const launch = interpolate(frame, [[64, 0], [84, 1]], "easeIn")
  const back   = interpolate(frame, [[96, 0], [118, 1]], "backOut")

  return Scene.frame(viewport, Scene.group([
    background,
    ...streaks(x, y, launch),
    card(x, y, enter, label),
  ]))
}`
