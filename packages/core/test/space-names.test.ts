import { expectTypeOf, it } from "@effect/vitest"
import { Space, Video, VideoUI } from "corte-video"
import { Schema } from "effect"

const Farm = Space.make("Farm", {
  meshes: { cow: Space.box(), floor: Space.box() },
  inputs: { sign: "texture" },
  panoramas: { field: Space.image("field.hdr") },
})
const Other = Space.make("Other", {
  meshes: { cow: Space.box(), floor: Space.box() },
  inputs: { sign: "texture" },
  panoramas: { field: Space.image("field.hdr") },
})
const camera: Space.Camera = { position: [0, 2, 6], projection: { kind: "perspective", fov: 35 } }
const Pen = Farm.view({ name: "Pen", slots: ["inside"], view: (h) => h.group(h.slots.inside) })
const Cow = Farm.view({
  name: "Cow",
  props: Schema.Struct({ x: Schema.Finite }),
  reads: { time: Video.Time },
  view: (h) => h.mesh("cow").position([h.props.x, 0, h.reads.time.age]),
})
const Field = Farm.view({
  name: "Field",
  view: (h) => {
    const dots = [{ x: 1, y: 2, tint: "red" }]
    const things: ReadonlyArray<Space.Thing> = [{ mesh: "cow", color: "red" }]
    // @ts-expect-error An instance batch requires placements.
    h.group(h.instances.children(h.mesh("cow")))
    // @ts-expect-error A world isn't a piece.
    h.instances.placements([]).children(h.world.camera(camera))
    // @ts-expect-error Pieces must share their catalog.
    h.instances.placements([{}]).children(Other.mesh("cow"))
    // @ts-expect-error A video placement is not a spatial placement.
    h.instances.placements(dots)
    // @ts-expect-error Put the mesh under children, not in the placement list.
    h.instances.placements(things)
    // @ts-expect-error Choose a mesh before placing it.
    h.mesh()
    // @ts-expect-error A mesh takes exactly one catalog name.
    h.mesh("cow", "floor")
    // @ts-expect-error Unknown mesh.
    h.mesh("horse")
    // @ts-expect-error Sky from a different catalog.
    h.world.camera(camera).environment({ sky: { kind: "panorama", panorama: "night" } })
    // @ts-expect-error A color input cannot supply normals.
    h.mesh("cow").material({ normalMap: "sign" })
    // @ts-expect-error Unknown texture.
    h.mesh("cow").material({ texture: "sing" })
    // @ts-expect-error A world needs a camera.
    void h.world.children
    // @ts-expect-error A different catalog with matching keys.
    h.group(Other.mesh("cow"))
    // @ts-expect-error A world can't be nested in a group.
    h.group(h.world.camera(camera).children())
    // @ts-expect-error Local and world targets are mutually exclusive.
    h.spotLight.position([0, 1, 0]).target({ local: [1, 0, 0], world: [1, 0, 0] })
    // @ts-expect-error Missing props.
    Cow(h, {})
    Pen(h, {})
    // @ts-expect-error Unknown slot.
    Pen(h, { slots: { inside: h.group(), another: h.group() } })
    return h.world
      .camera(camera)
      .children(Pen(h, { slots: { inside: [Cow(h, { props: { x: 1 } }), h.mesh("floor")] } }))
  },
})
const Shot = Video.view({
  name: "Shot",
  view: (h) => {
    // @ts-expect-error The video drawing needs a world.
    h.space()
    // @ts-expect-error The second argument supplies textures, not another world.
    h.space(Field(h, {}), Field(h, {}))
    // @ts-expect-error A spatial piece isn't a drawing.
    h.group(Cow(h, { props: { x: 1 } }))
    // @ts-expect-error A piece isn't a complete world.
    h.space(Cow(h, { props: { x: 1 } }), { sign: h.rect })
    // @ts-expect-error Missing input.
    h.space(Field(h, {}))
    // @ts-expect-error Extra input.
    h.space(Field(h, {}), { sign: h.rect, copy: h.rect })
    return h.space(Field(h, {}), { sign: h.rect })
  },
})
it("tracks catalog names and time requirements through slots", () => {
  expectTypeOf<Space.MeshName<typeof Farm>>().toEqualTypeOf<"cow" | "floor">()
  expectTypeOf<Space.PanoramaName<typeof Farm>>().toEqualTypeOf<"field">()
  // @ts-expect-error Time required by the part supplied in a slot.
  const missing = VideoUI.prerender(Shot, {}, { width: 32, height: 32 })
  expectTypeOf(missing).toBeObject()
})

const SameName = Space.make("Farm", {
  meshes: { cow: Space.box(), floor: Space.box() },
  panoramas: { field: Space.image("field.hdr") },
})
const blank = SameName.world.camera(camera).children()
const full = Farm.world
  .camera(camera)
  .children()
  .environment({ background: "#111111" })
  .children(Farm.pointLight.style({ color: "#FFFFFF", range: 5 }).position([0, 1, 0]).key("lamp"))
export const checkCatalogs = (h: Video.H, flag: boolean) => {
  const span = Space.between([0, 0, 0], [0, 1, 0], 1)
  const herd = Farm.instances
    .rotation([0, 45, 0])
    .children(Cow(h, { props: { x: 1 } }))
    .placements([span])
  h.space(Farm.world.camera(camera).children(herd), { sign: h.rect }).shutter({ samples: 2 })
  const still = SameName.instances.placements([span]).children(SameName.mesh("cow"))
  // @ts-expect-error Static copies cannot add a clock.
  void h.space(SameName.world.camera(camera).children(still)).shutter
  // @ts-expect-error Different input requirements under the same catalog name.
  SameName.group(Farm.mesh("cow"))
  // @ts-expect-error This branch needs sign. Bind inputs before choosing the picture.
  h.space(flag ? blank : full)
  // @ts-expect-error A world without inputs accepts no texture map.
  h.space(blank, { sign: h.rect })
  // @ts-expect-error Reading the time outside a static world cannot produce subframes.
  void h.space(blank).geometry({ width: 100 }).shutter
  // @ts-expect-error An animated texture alone is not time sampled by a spatial shutter.
  void h.space(full, { sign: Shot(h, {}) }).shutter
  // @ts-expect-error A drawing input needs a string name.
  Space.make("Number", { meshes: { cow: Space.box() }, inputs: { 1: "texture" } })
}

export const inputSets = (
  h: Video.H,
  choice: { sign: "texture" } | { other: "texture" },
  widened: Readonly<Record<string, "texture">>,
) => {
  // @ts-expect-error A choice of different names has no fixed set of inputs.
  Space.make("Choice", { meshes: { cow: Space.box() }, inputs: choice })
  // @ts-expect-error An index signature loses the set of required drawings. Use "dynamic" explicitly.
  Space.make("Widened", { meshes: { cow: Space.box() }, inputs: widened })
  const Set = Space.make("Set", { meshes: { cow: Space.box() }, inputs: "dynamic" })
  const frame = Set.world.camera(camera).children(Set.mesh("cow").material({ texture: "sign" }))
  return h.space(frame, { sign: h.rect })
}

const OptionalClock = SameName.view({
  name: "OptionalClock",
  reads: { time: { owner: Video.Time, optional: true } },
  view: (h) => h.world.camera(camera).children(h.mesh("cow").position([h.reads.time?.age ?? 0, 0, 0])),
})
export const checkClock = (h: Video.H, wide: Space.Picture<typeof SameName, Video.Provided>) => {
  // @ts-expect-error A list of allowed providers does not establish that a world reads time.
  void h.space(wide).shutter
  return h.space(OptionalClock(h, {})).shutter({ samples: 3 })
}

export const checkVariants = (h: Video.H) => {
  const ink = h.rect.geometry({ width: 4, height: 4 })
  const dots = h.instances.variants({ dot: ink, glow: ink })
  // @ts-expect-error A named variant needs a selector, even with one name.
  h.instances.variants({ dot: ink }).placements([{ x: 0, y: 0 }])
  // @ts-expect-error A key typo can't widen the templates.
  dots.placements([{ x: 1, y: 1, variant: "dots" }])
  // @ts-expect-error Supply either named variants or children.
  void dots.children
  // @ts-expect-error A single template cannot have a selector.
  h.instances.placements([{ x: 1, y: 1, variant: "dot" }]).children(ink)
  // @ts-expect-error A mesh is not a video drawing.
  h.instances.variants({ dot: Farm.mesh("cow") })
  // @ts-expect-error An empty variant catalog can never select a drawing.
  h.instances.variants({})
  // @ts-expect-error Each variant needs a nonempty name.
  h.instances.variants({ "": ink })
  // @ts-expect-error Only named variants accept selectors.
  Farm.instances.placements([{ position: [0, 0, 0], variant: "test" }])
  // @ts-expect-error A spatial batch needs a template.
  Farm.group(Farm.instances.placements([{}]))
  // @ts-expect-error The catalog of each variant must match.
  Farm.instances.variants({ cow: Other.mesh("cow") })
  // @ts-expect-error Only ordinary parts can be repeated.
  Farm.instances.variants({ world: full })
  // @ts-expect-error Spelling checked for spatial variants.
  Farm.instances.variants({ cow: Farm.mesh("cow") }).placements([{ variant: "calf" }])
  const herd = Farm.instances
    .variants({ cow: Cow(h, { props: { x: 4 } }), floor: Farm.mesh("floor") })
    .placements([{ variant: "cow" }])
  return h.space(Farm.world.camera(camera).children(herd), { sign: ink }).shutter({ samples: 2 })
}
