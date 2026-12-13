import { expectTypeOf, it } from "@effect/vitest"
import { Space, Video, VideoUI } from "corte-video"
import { Schema } from "effect"

const cow = Space.box()
const floor = Space.plane()
const field = Space.image("field.hdr")
const sign = Space.input("sign")
const e = Space.tags
const camera: Space.Camera = { position: [0, 2, 6], projection: { kind: "perspective", fov: 35 } }
const Pen = Space.view({ name: "Pen", slots: ["inside"], view: (h) => h.group(h.slots.inside) })
const Cow = Space.view({
  name: "Cow",
  props: Schema.Struct({ x: Schema.Finite }),
  reads: { time: Video.Time },
  view: (h) => h.mesh(cow).position([h.props.x, 0, h.reads.time.age]),
})
const Field = Space.view({
  name: "Field",
  view: (h) => {
    const dots = [{ x: 1, y: 2, tint: "red" }]
    const things: ReadonlyArray<Space.Thing> = [{ mesh: "cow", color: "red" }]
    // @ts-expect-error An instance batch requires placements.
    h.group(h.instances.children(h.mesh(cow)))
    // @ts-expect-error A world isn't a piece.
    h.instances.placements([]).children(h.world.camera(camera))
    // @ts-expect-error A video placement is not a spatial placement.
    h.instances.placements(dots)
    // @ts-expect-error Put the mesh under children, not in the placement list.
    h.instances.placements(things)
    const wrongClip = { animation: { clip: "Open", time: 0, loops: false } }
    const wrongNode = { nodes: { Lid: { visible: true, translation: [0, 1, 2] } } }
    // @ts-expect-error The animation setter checks extracted values too.
    h.mesh(cow).animation(wrongClip.animation)
    const blend = [
      { clip: "Walk", time: 0, weight: 0.5 },
      { clip: "Run", time: 1 },
    ]
    const wrongBlend = [...blend, wrongClip.animation]
    const badLayer = { Arm: { animation: wrongBlend } }
    h.mesh(cow)
      .animation(blend)
      .nodes({ Arm: { animation: blend } })
      .nodes({ Arm: { animation: undefined } })
    h.mesh(cow)
      .animation([])
      .pose({ animation: blend, nodes: { Arm: { animation: blend } } })
    // @ts-expect-error Every sample takes loop, including those in extracted arrays.
    h.mesh(cow).animation(wrongBlend)
    // @ts-expect-error Reject a misspelled weight.
    h.mesh(cow).animation([{ clip: "Walk", time: 0, wieght: 1 }])
    // @ts-expect-error Reject extra properties in node layers too.
    h.mesh(cow).nodes(badLayer)
    // @ts-expect-error Shared poses check every layer.
    h.mesh(cow).pose({ nodes: badLayer })
    // @ts-expect-error Shared poses cannot clear a layer with undefined.
    h.mesh(cow).pose({ nodes: { Arm: { animation: undefined } } })
    // @ts-expect-error Projection takes exactly the same animation as the builder.
    Space.nodePlacement(cow, "Arm", { animation: wrongBlend })
    // @ts-expect-error The node setter checks each node's fields.
    h.mesh(cow).nodes(wrongNode.nodes)
    // @ts-expect-error Sampling a clip requires a time.
    h.mesh(cow).animation({ clip: "Open" })
    // @ts-expect-error Removal applies to a builder, never a shared pose.
    h.mesh(cow).pose({ nodes: { Lid: { rotation: undefined } } })
    h.mesh(cow).nodes({ Face: { morphs: { Smile: undefined, Blink: 0 } } })
    // @ts-expect-error A shared pose carries numeric weights, never builder removals.
    h.mesh(cow).pose({ nodes: { Face: { morphs: { Smile: undefined } } } })
    // @ts-expect-error Morph weights are numbers.
    h.mesh(cow).nodes({ Face: { morphs: { Smile: true } } })
    // @ts-expect-error A generated shape has no imported nodes.
    void h.box.geometry({}).nodes
    // @ts-expect-error A clip takes loop, even in an extracted value.
    h.mesh(cow).pose(wrongClip)
    // @ts-expect-error A node takes position.
    h.mesh(cow).pose(wrongNode)
    // @ts-expect-error Projection accepts exactly the same controls.
    Space.nodePlacement(cow, "Lid", wrongNode)
    const clips = { open: wrongClip.animation, close: { clip: "Close", time: 1 } }
    const lids = { open: wrongNode.nodes.Lid, close: { visible: false } }
    const choose = (take: keyof typeof clips) => {
      // @ts-expect-error A typo on just one branch is still a typo.
      h.mesh(cow).animation(clips[take])
      // @ts-expect-error Check every variant of a node edit.
      h.mesh(cow).nodes({ Lid: lids[take] })
      // @ts-expect-error Shared poses check all clip variants.
      h.mesh(cow).pose({ animation: clips[take] })
      // @ts-expect-error Point queries check all node variants.
      Space.nodePlacement(cow, "Lid", { nodes: { Lid: lids[take] } })
      return h
        .mesh(cow)
        .animation(take === "open" ? { clip: "Open", time: 1, loop: false } : clips.close)
        .nodes(take === "open" ? { Lid: { rotation: [0, 80, 0] } } : { Base: { visible: false } })
    }
    choose("open")
    const studio = h.scene(Space.file("studio.glb")).material({ color: "white" }).pose({ animation: clips.close })
    h.world.camera(studio.camera("Cab")).children(studio, studio.lights(["Headlamp"]))
    // @ts-expect-error A camera selection goes on the world.
    h.group(studio.camera("Cab"))
    // @ts-expect-error Light filters take a list, including an empty one for darkness.
    studio.lights("Headlamp")
    // @ts-expect-error Camera queries check the same pose edits.
    Space.nodeCamera(cow, "Cab", wrongNode)
    // @ts-expect-error A captured selection names a registered model.
    const missingCamera: Space.World<"car">["camera"] = { mesh: "bike", node: "Cab", placements: [] }
    // @ts-expect-error Choose one named camera or an explicit lens.
    const ambiguous: Space.World["camera"] = { ...camera, mesh: "car", node: "Cab", placements: [] }
    void [missingCamera, ambiguous]
    // @ts-expect-error Choose a mesh before placing it.
    h.mesh()
    // @ts-expect-error A mesh takes exactly one model.
    h.mesh(cow, floor)
    // @ts-expect-error Use the model value.
    h.mesh("horse")
    // @ts-expect-error A sky needs an image or a panorama.
    h.world.camera(camera).environment({ sky: { kind: "panorama", panorama: "night" } })
    // @ts-expect-error An input is an opaque value.
    h.mesh(cow).material({ normalMap: { name: "sign" } })
    // @ts-expect-error A texture takes a value.
    h.mesh(cow).material({ texture: "sing" })
    // @ts-expect-error A world needs a camera.
    void h.world.children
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
      .environment({ sky: { kind: "panorama", panorama: field } })
      .children(Pen(h, { slots: { inside: [Cow(h, { props: { x: 1 } }), h.mesh(floor).material({ texture: sign })] } }))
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
it("tracks live drawings and time requirements through slots", () => {
  // @ts-expect-error Time required by the part supplied in a slot.
  const missing = VideoUI.prerender(Shot, {}, { width: 32, height: 32 })
  expectTypeOf(missing).toBeObject()
})

const blank = e.world.camera(camera).children()
const full = e.world
  .camera(camera)
  .children(e.mesh(cow).material({ texture: sign }))
  .environment({ background: "#111111" })
  .children(e.pointLight.style({ color: "#FFFFFF", range: 5 }).position([0, 1, 0]).key("lamp"))
export const checkInputs = (h: Video.H, flag: boolean, name: string, maybe: "" | "hello") => {
  const span = Space.between([0, 0, 0], [0, 1, 0], 1)
  const herd = e.instances
    .rotation([0, 45, 0])
    .children(Cow(h, { props: { x: 1 } }))
    .placements([span])
  h.space(e.world.camera(camera).children(herd)).shutter({ samples: 2 })
  const still = e.instances.placements([span]).children(e.mesh(cow))
  // @ts-expect-error Static copies cannot add a clock.
  void h.space(e.world.camera(camera).children(still)).shutter
  // @ts-expect-error One branch needs sign.
  h.space(flag ? blank : full)
  // @ts-expect-error A world without inputs accepts no texture map.
  h.space(blank, { sign: h.rect })
  // @ts-expect-error Reading the time outside a static world cannot produce subframes.
  void h.space(blank).geometry({ width: 100 }).shutter
  // @ts-expect-error An animated texture alone is not time sampled by a spatial shutter.
  void h.space(full, { sign: Shot(h, {}) }).shutter
  // @ts-expect-error Fixed drawing names cannot be empty.
  Space.input(maybe)
  // @ts-expect-error A dynamic input must opt into runtime checks.
  Space.input(name)
  const dynamic = e.plane.material({ texture: Space.input(name, { dynamic: true }) })
  const mixed = blank.children(dynamic, e.box.material({ texture: sign }))
  // @ts-expect-error Dynamic names preserve known requirements.
  h.space(mixed, { typo: h.rect })
  h.space(mixed, { sign: h.rect, [name]: h.rect })
  const video = e.mesh(cow).material({ texture: sign })
  const poster = Space.image("poster.png")
  h.space(blank.children(video.material({ texture: poster })))
  h.space(
    blank.children(
      e
        .mesh(cow)
        .materials({ Face: { texture: sign } })
        .materials({ Face: { texture: poster } }),
    ),
  )
  // @ts-expect-error Material keys are exact.
  e.box.material({ color: "red", rougness: 0.4 })
  // @ts-expect-error Surface material keys are exact.
  e.mesh(cow).materials({ Display: { color: "red", texure: sign } })
  const info = Space.input("info")
  const overrides = flag ? { Front: { texture: sign } } : { Rear: { texture: info } }
  const screens = blank.children(e.mesh(cow).materials(overrides))
  // @ts-expect-error A conditional surface still needs its drawings.
  h.space(screens)
  h.space(screens, { sign: h.rect, info: h.rect })
  // @ts-expect-error One input cannot be read as both color and normals.
  h.space(blank.children(video, e.plane.material({ normalMap: sign })), { sign: h.rect })
  h.space(blank.children(video, e.plane.material({ normalMap: info })), { sign: h.rect, info: h.rect })
}

const OptionalClock = Space.view({
  name: "OptionalClock",
  reads: { time: { owner: Video.Time, optional: true } },
  view: (h) => h.world.camera(camera).children(h.mesh(cow).position([h.reads.time?.age ?? 0, 0, 0])),
})
export const checkClock = (h: Video.H, wide: Space.Picture<never, Video.Provided>) => {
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
  h.instances.variants({ dot: e.mesh(cow) })
  // @ts-expect-error An empty variant catalog can never select a drawing.
  h.instances.variants({})
  // @ts-expect-error Each variant needs a nonempty name.
  h.instances.variants({ "": ink })
  // @ts-expect-error Only named variants accept selectors.
  e.instances.placements([{ position: [0, 0, 0], variant: "test" }])
  // @ts-expect-error A spatial batch needs a template.
  e.group(e.instances.placements([{}]))
  // @ts-expect-error Only ordinary parts can be repeated.
  e.instances.variants({ world: full })
  // @ts-expect-error Spelling checked for spatial variants.
  e.instances.variants({ cow: e.mesh(cow) }).placements([{ variant: "calf" }])
  const herd = e.instances
    .variants({ cow: Cow(h, { props: { x: 4 } }), floor: e.mesh(floor).material({ texture: sign }) })
    .placements([{ variant: "cow" }])
  return h.space(e.world.camera(camera).children(herd), { sign: ink }).shutter({ samples: 2 })
}

// A program carries the live drawings left on each surface through to h.space.
export const checkShader = (h: Video.H) => {
  const Ink = Space.shader("Ink", {
    params: Schema.Struct({ gain: Schema.Finite }),
    inputs: { logo: "color", grain: "data" },
    surface: "surface.color = sample_logo(input.uv).rgb * params.gain;",
  })
  const images = { logo: sign, grain: field }
  const paint = Ink.with({ gain: 1 }, images)
  const model = e.mesh(cow).materials({ Body: paint })
  h.space(e.world.camera(camera).children(model), { sign: h.rect })
  // @ts-expect-error The named surface samples a drawing.
  h.space(e.world.camera(camera).children(model))
  h.space(e.world.camera(camera).children(model.materials({ Body: { shader: null } })))
  // @ts-expect-error A program needs a stage.
  Space.shader("Empty", { params: Schema.Struct({}) })
  // @ts-expect-error Parameter layout requires a value in every sample.
  Space.shader("Optional", { params: Schema.Struct({ gain: Schema.optionalKey(Schema.Finite) }), surface: "" })
  const extra = { gain: 1, gaim: 2 }
  // @ts-expect-error Check extracted parameter names.
  Ink.with(extra, images)
  // @ts-expect-error A named input is missing.
  Ink.with({ gain: 1 }, { logo: sign })
  const raw = {
    roughness: 1,
    shader: { name: "Ink", inputs: { logo: "sign" }, params: { gain: 1 }, maxDisplacement: 0 },
  }
  // @ts-expect-error A captured texture key cannot replace the authored binding.
  e.box.material(raw)
  // @ts-expect-error Mesh assets carry plain materials.
  const invalid: Space.Surface = { triangles: 1, material: raw }
  void invalid
}
