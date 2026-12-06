import { Effect } from "effect"
import { Composition, Film, Video } from "corte"

// A film for the CLI's tests whose views are where a view's root element doesn't name them: one
// that returns another view, one that returns a window of time, one a stack stretches, one whose
// stroke paints past its shape, one wholly off the frame, one that paints nothing, and one off the
// frame whose shadow, cast by the group around it, is on it, and one whose group clips it before
// casting its shadow past the clip.

const Shadow = Video.view({
  name: "Shadow",
  view: (h) => h.rect.geometry({ x: 10, y: 10, width: 20, height: 20 }).style({ fill: "#E0B000" }),
})
const Stage = Video.view({ name: "Stage", view: (h) => Shadow(h, {}) })
const Timed = Video.view({
  name: "Timed",
  view: (h) =>
    Video.during(h, { from: 0, durationInFrames: 10 }, () =>
      h.rect.geometry({ x: 50, y: 10, width: 20, height: 20 }).style({ fill: "#3070E0" }),
    ),
})
const Bar = Video.view({
  name: "Bar",
  view: (h) => h.rect.geometry({ x: 0, y: 0, width: 10, height: 10 }).style({ fill: "#30C070" }),
})
const Ring = Video.view({
  name: "Ring",
  view: (h) =>
    h.rect
      .geometry({ x: 200, y: 50, width: 20, height: 20 })
      .style({ fill: "#E05050", stroke: { width: 40, color: "#3070E0" } }),
})
const Gone = Video.view({
  name: "Gone",
  view: (h) => h.rect.geometry({ x: 500, y: 50, width: 20, height: 20 }).style({ fill: "#FFFFFF" }),
})

const Ghost = Video.view({
  name: "Ghost",
  view: (h) =>
    h.group.children(
      h.rect.geometry({ x: 260, y: 10, width: 20, height: 20 }),
      h.group.opacity(0).children(h.rect.geometry({ x: 290, y: 10, width: 20, height: 20 }).style({ fill: "#FFFFFF" })),
    ),
})

const Caster = Video.view({
  name: "Caster",
  view: (h) => h.rect.geometry({ x: -50, y: 120, width: 20, height: 20 }).style({ fill: "#30C070" }),
})

const Clipped = Video.view({
  name: "Clipped",
  view: (h) => h.rect.geometry({ x: 10, y: 150, width: 20, height: 20 }).style({ fill: "#E0B000" }),
})

const Root = Video.view({
  name: "Root",
  view: (h) =>
    h.group.children(
      Stage(h, {}),
      Timed(h, {}),
      h.stack.translateBy({ x: 100, y: 10 }).size({ width: 40, height: 60 }).align("stretch").children(Bar(h, {})),
      Ring(h, {}),
      Gone(h, {}),
      Ghost(h, {}),
      h.group.shadow({ x: 100, y: 0, blur: 0, color: "#000000" }).children(Caster(h, {})),
      h.group
        .clip({ x: 0, y: 140, width: 100, height: 40 })
        .shadow({ x: 100, y: 0, blur: 0, color: "#000000" })
        .children(Clipped(h, {})),
    ),
})

export default Composition.entry(
  Film.composition({
    video: { width: 320, height: 180, fps: 10 },
    timeline: () => Film.shot(Root, Effect.sleep("1 second")),
  }),
)
