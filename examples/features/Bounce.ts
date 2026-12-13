import { Animation, Easing, Film, Space, Video } from "corte-video"
import { Effect } from "effect"

// A white housing in a dark studio and, beside it, a card a spot lights from above. The spot
// misses the housing, yet the housing's side toward the card takes the card's color: red, then
// blue as the card turns blue, fainter as it slides away, gone while a black flag passes between
// them. The camera pushes in until the card is out of the picture, and the color stays. Nothing
// here places a colored fill light by hand.

const hues = ["#D02010", "#1040D0", "#20A040"] as const

const Studio = Space.view({
  name: "Studio",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const swing = Animation.progress(now, {}, { easing: Easing.easeInOut })
    // The card slides out and back, and changes color twice on the way.
    const away = 0.9 * Math.sin(Math.PI * Animation.progress(now, { start: "1 second", length: "2 seconds" }))
    const hue = hues[Math.min(hues.length - 1, Math.floor(now.age / 2))] ?? hues[0]
    // The flag crosses between them near the end.
    const flag = -2 + 4 * Animation.progress(now, { start: "4.2 seconds", length: "1.4 seconds" })
    // From a wide view that holds both, the camera pushes in on the housing's side until the card
    // is out of the picture.
    const mix = (a: number, b: number) => a + (b - a) * swing
    return h.world
      .camera({
        position: [mix(1.4, 0.95), mix(1.6, 0.12), mix(3.8, 2.1)],
        target: [mix(0.6, 0.45), mix(-0.1, 0), 0],
        projection: { kind: "perspective", fov: mix(42, 13) },
      })
      .environment({
        // A soft grey sky lights the housing from all round; no sun.
        sky: { kind: "gradient", zenith: "#A8B0BC", horizon: "#C8CCD2", ground: "#5A5C60", shown: false },
        light: { direction: [-0.4, 1, 0.6], color: "#000000", ambient: 0.3 },
        background: "#07080B",
        tone: "neutral",
      })
      .children(
        h.group
          .ambient("surroundings")
          .children(
            h.box
              .geometry({ width: 1, height: 1.2, depth: 1, radius: 0.08, segments: 4 })
              .material({ color: "#E6E4DE" }),
          ),
        h.box
          .position([1.35 + away, -0.25, 0])
          .rotation([0, 0, 40])
          .scale([1.3, 0.03, 1.3])
          .material({ color: hue, roughness: 0.8 }),
        h.box.position([0.78, flag, 0]).scale([0.03, 1.6, 1.6]).material({ color: "#0A0A0C" }),
        h.spotLight
          .position([1.4 + away, 3.4, 0])
          .target({ world: [1.4 + away, -0.25, 0] })
          .style({ color: "#FFF6EA", intensity: 4, range: 9, angle: 26, shadow: true }),
      )
  },
})

const Shot = Video.view({ name: "Shot", view: (h) => h.space(Studio(h, {})) })
export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Shot, Effect.void, { length: "6 seconds" }),
  }),
)
