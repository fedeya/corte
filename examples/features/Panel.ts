import { Animation, Easing, Film, Space, Video } from "corte-video"
import { defaultFont } from "../hello-video/settings.ts"

// One source, one flag. Keep the camera still so a floor or highlight pixel can be
// compared at any point in the sweep. All distances are in the same studio units.
// The matte floor curves up into the back wall, starting at z = -2.
const backdrop = Space.loft({
  caps: false,
  sections: [-20, 20].map((x): Array<Space.Vec3> => [
    [x, 0, 16],
    [x, 0, 16],
    ...Array.from({ length: 49 }, (_, i): Space.Vec3 => {
      const angle = (Math.PI * i) / 96
      return [x, 2 * (1 - Math.cos(angle)), -2 - 2 * Math.sin(angle)]
    }),
    [x, 12, -4],
    [x, 12, -4],
    [x, 12, -5],
    [x, -1, -5],
    [x, -1, 16],
  ]),
})

const shell = Space.lathe({
  segments: 192,
  profile: [
    [0, 0],
    [0.89, 0],
    [0.95, 0.02],
    [0.99, 0.06],
    [1, 0.12],
    [0.9, 1.27],
    [0.89, 1.32],
    [0.85, 1.36],
    [0.8, 1.37],
    [0, 1.37],
  ],
})
const cap = Space.lathe({
  segments: 192,
  profile: [
    [0, 0],
    [0.83, 0],
    [0.88, 0.02],
    [0.9, 0.055],
    [0.9, 1.02],
    [0.895, 1.04],
    [0.875, 1.055],
    [0.875, 1.08],
    [0.895, 1.095],
    [0.9, 1.11],
    [0.9, 1.19],
    [0.89, 1.225],
    [0.86, 1.25],
    [0.82, 1.26],
    [0, 1.26],
  ],
})
const steel = { color: "#758596", metalness: 1, roughness: 0.22 }
const Product = (h: Space.H, receive: boolean) =>
  h.group
    .position([2, 0, -0.65])
    .children(
      h.mesh(shell).material({ color: "#DB3C22", roughness: 0.42, coat: { roughness: 0.09 } }),
      h.cylinder.position([0, 1.38, 0]).scale([1.57, 0.06, 1.57]).material(steel),
      h.mesh(cap).position([0, 1.4, 0]).material(steel).shadow({ receive }),
    )

const Panel = (h: Space.H, width: number, turn: number) => {
  const height = 3.2
  const color = "#FFF6E9"
  return h.group
    .position([-3, 2.1, 0.65])
    .rotation([turn, 0, 0])
    .children(
      h.rectAreaLight
        .position([0, 0, 0])
        .target({ local: [5, 0, 0] })
        .style({ width, height, color, intensity: 1 }),
      // The panel has no visible face. Show its aperture just behind the emitting plane.
      h.box
        .position([-0.05, 0, 0])
        .scale([0.09, height, width])
        .material({ color, unlit: true })
        .shadow({ cast: false, receive: false }),
    )
}

const casts = (seconds: number) => seconds < 9 || seconds >= 10
const receives = (seconds: number) => seconds < 10 || seconds >= 11

const Studio = Space.view({
  name: "Studio",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const move = (start: `${number} seconds`, length: `${number} seconds`) =>
      Animation.progress(now, { start, length }, { easing: Easing.easeInOut })
    const sweep = move("0.3 seconds", "3.4 seconds")
    // Leave the flag across part of the panel for the changes of width and angle.
    const reopen = move("4 seconds", "0.6 seconds")
    const widen = move("4.6 seconds", "1.2 seconds")
    const turn = move("6 seconds", "1.3 seconds")
    const approach = move("7.5 seconds", "1.2 seconds")
    return h.world
      .camera({ position: [4.4, 2.77, 10.4], target: [0, 1.69, 0.35], projection: { kind: "perspective", fov: 28 } })
      .environment({
        light: { direction: [0, 1, 0], color: "#000000", ambient: 0, sky: "#000000", ground: "#000000" },
        background: "#161C26",
        tone: "neutral",
      })
      .children(
        h.mesh(backdrop).material({ color: "#96ABBF", roughness: 1 }),
        Panel(h, 1.22 * (1 + widen), 90 * turn),
        // A charcoal face and a vermilion edge keep the flag legible against black.
        // Only the opaque plate participates in the test. The edge is a marker.
        h.group.position([-0.28 + 0.91 * approach, 1.83, 2.45 - 2.05 * sweep + 0.6 * reopen]).children(
          h.box
            .scale([0.047, 3.5, 1.85])
            .material({ color: "#282B32", unlit: true })
            .shadow({ cast: casts(now.age) }),
          h.box
            .position([0, 0, 0.93])
            .scale([0.048, 3.5, 0.01])
            .material({ color: "#FF6231", unlit: true })
            .shadow({ cast: false, receive: false }),
        ),
        Product(h, receives(now.age)),
      )
  },
})

const caption = (seconds: number) => {
  if (seconds < 2.1) return "Barrido sobre el piso"
  if (seconds < 4.5) return "Metal y barniz"
  if (seconds < 6) return "Doble ancho"
  if (seconds < 7.5) return "Giro de 90°"
  if (seconds < 9) return "Placa más cerca de la pieza"
  if (!casts(seconds)) return "Placa · proyección desactivada"
  if (!receives(seconds)) return "Tapa · recepción desactivada"
  return "Ambos controles activos"
}

// The labels describe the inputs, independent of what this renderer supports.
const Shot = Video.view({
  name: "Panel",
  reads: { time: Video.Time },
  view: (h) =>
    h.group(
      h.space(Studio(h, {})).geometry({ width: "fill", height: "fill" }),
      h.label
        .geometry({ at: { x: 1810, y: 80 }, anchor: { x: "end" } })
        .style({ fontSize: 40, fill: "#FFF6E9" })
        .children(caption(h.reads.time.age)),
    ),
})
export default Film.entry(
  Film.make({
    defaultFont,
    video: { width: 1920, height: 1080, fps: 30 },
    timeline: () => Film.shot(Shot, { length: "12 seconds" }),
  }),
)
