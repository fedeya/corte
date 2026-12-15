import { Film, Video } from "corte-video"

// Rendered outside the workspace with the peers a new film actually installs.
// Effect UI's shared state contract can change even in a patch release.
const Card = Video.view({
  name: "Card",
  view: (h) => Video.room(h, ({ width, height }) => h.rect.geometry({ width, height }).style({ fill: "#FFBA55" })),
})

export default Film.entry(
  Film.make({ video: { width: 320, height: 180, fps: 30 }, timeline: () => Film.shot(Card, { length: "1 second" }) }),
)
