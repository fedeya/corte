import { Animation, Easing, Film, Space, Video } from "corte-video"
import { Effect } from "effect"

// An avenue of trees at dusk and a balloon drifting over it. The camera flies down the avenue to
// the balloon and back out: each tree and the balloon swap to a finer version as the camera comes
// near and a coarser one as it leaves, every copy on its own. Nothing in the film measures how far
// the camera is: each part says, next to each version, how near a view must be to draw it.
const models = {
  ground: Space.plane({ width: 400, height: 400 }),
  trunk: Space.cylinder({ segments: 32 }),
  roughTrunk: Space.cylinder({ segments: 6 }),
  crown: Space.sphere({ segments: 96, rings: 48 }),
  crownMiddle: Space.sphere({ segments: 18, rings: 9 }),
  crownFar: Space.sphere({ segments: 10, rings: 5 }),
  envelope: Space.sphere({ segments: 128, rings: 64 }),
  envelopeFar: Space.sphere({ segments: 12, rings: 6 }),
  basket: Space.box({ radius: 0.05 }),
}
const leaf = "#3F6B3A"
const bark = "#5A4030"

// A tree in three versions: whole up close, its crown coarser past 14 of its units, and past 60 a
// crown alone, which a far view can't tell from the trunk under it.
const Tree = Space.view({
  name: "Tree",
  view: (h) =>
    h.detail.levels([
      {
        within: 14,
        show: [
          h.mesh(models.trunk).position([0, 1, 0]).scale([0.25, 2, 0.25]).material({ color: bark }),
          h.mesh(models.crown).position([0, 2.8, 0]).scale([1.8, 2.2, 1.8]).material({ color: leaf, roughness: 0.8 }),
        ],
      },
      {
        within: 60,
        show: [
          h.mesh(models.roughTrunk).position([0, 1, 0]).scale([0.25, 2, 0.25]).material({ color: bark }),
          h.mesh(models.crownMiddle).position([0, 2.8, 0]).scale([1.8, 2.2, 1.8]).material({ color: leaf }),
        ],
      },
      { show: h.mesh(models.crownFar).position([0, 2.6, 0]).scale([1.8, 2.6, 1.8]).material({ color: leaf }) },
    ]),
})

// The balloon: fine near, coarse far, and nothing past 160, where it's a speck.
const Balloon = Space.view({
  name: "Balloon",
  view: (h) =>
    h.detail.levels([
      {
        within: 25,
        show: [
          h
            .mesh(models.envelope)
            .position([0, 2.4, 0])
            .scale([3, 3.6, 3])
            .material({ color: "#E0533A", roughness: 0.5 }),
          h.mesh(models.basket).scale([0.9, 0.7, 0.9]).material({ color: "#8A6A44" }),
        ],
      },
      {
        within: 160,
        show: h.mesh(models.envelopeFar).position([0, 2.4, 0]).scale([3, 3.6, 3]).material({ color: "#E0533A" }),
      },
    ]),
})

// Two rows of trees down the avenue, one every 8 units.
const rows = Array.from({ length: 40 }, (_, i): Space.Instance => ({
  position: [i % 2 === 0 ? -6 : 6, 0, -8 * Math.floor(i / 2)],
  rotation: [0, i * 47, 0],
  scale: 0.85 + 0.3 * ((i * 7) % 5) * 0.25,
}))

const Avenue = Space.view({
  name: "Avenue",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // In for the first half, out for the second: every threshold crossed both ways.
    const flight = Animation.progress(now, {}, { easing: Easing.easeInOut })
    const toward = flight < 0.5 ? flight * 2 : 2 - flight * 2
    const z = 30 - 180 * toward
    // The balloon drifts toward the camera and climbs as the camera comes and goes.
    const balloon: Space.Vec3 = [0.6 * Math.sin(flight * 6), 5 + 3 * flight, -175 + 10 * flight]
    return h.world
      .camera({
        position: [0, 2.4 + 2 * toward, z],
        target: [0, 3 + 2 * toward, z - 40],
        projection: { kind: "perspective", fov: 50 },
      })
      .environment({
        light: { direction: [-0.6, 0.5, 0.4], color: "#FFD9A8", ambient: 0.18, sky: "#9DB4D9", ground: "#4A4436" },
        sky: { kind: "gradient", zenith: "#2D3F6E", horizon: "#F2A766", ground: "#4A4436" },
        fog: { color: "#C9A27E", near: 40, far: 260 },
        tone: "agx",
      })
      .children(
        h.mesh(models.ground).rotation([-90, 0, 0]).material({ color: "#6E6A4A", roughness: 0.9 }),
        h.instances.placements(rows).children(Tree(h, {})),
        h.group.position(balloon).children(Balloon(h, {})),
      )
  },
})

const Shot = Video.view({ name: "Shot", view: (h) => h.space(Avenue(h, {})) })
export default Film.entry(
  Film.make({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Shot, Effect.void, { length: "6 seconds" }),
  }),
)
