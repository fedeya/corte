import { expectTypeOf, it } from "@effect/vitest"
import { Assets, Space, Video, VideoUI } from "corte-video"
import { Effect, Schema } from "effect"
import { owner, WorldBindings } from "../../core/src/effect-ui/world.ts"
import { Component } from "effect/ui"

const cow = Space.box()
const floor = Space.plane()
const field = Assets.image("Field", "field.hdr")
const sign = Video.texture({ width: 64, height: 32 }, Video.tags.rect)
const e = Space.tags
const camera: Space.Camera = { position: [0, 2, 6], projection: { kind: "perspective", fov: 35 } }
const Pen = Space.view({ name: "Pen", slots: ["inside"], view: (h) => h.group(h.slots.inside) })
// A slot a view paints a surface with takes a drawing, and one it places takes parts.
const Screen = Space.view({
  name: "Screen",
  slots: ["picture", "stand"],
  view: (h) =>
    h.group(
      h.plane.material({ texture: Video.texture({ width: 64, height: 36 }, h.slots.picture), unlit: true }),
      h.slots.stand,
    ),
})
// A slot handed down is used as the part it's handed to uses it.
const Wall = Space.view({
  name: "Wall",
  slots: ["picture", "stand"],
  view: (h) => Screen(h, { slots: { picture: h.slots.picture, stand: Pen(h, { slots: { inside: h.slots.stand } }) } }),
})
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
    const file = Assets.model("studio.glb")
    // @ts-expect-error Set the size through Assets.model so the length is checked.
    h.mesh({ ...file, size: -1 })
    const studio = h.scene(file).material({ color: "white" }).pose({ animation: clips.close })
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
    // @ts-expect-error A picture is a value, not a name in an object.
    h.mesh(cow).material({ normalMap: { name: "sign" } })
    // @ts-expect-error A texture takes a value.
    h.mesh(cow).material({ texture: "sing" })
    // @ts-expect-error A drawing on a surface has a size of its own.
    h.mesh(cow).material({ texture: Video.tags.rect })
    // @ts-expect-error A picture's sampling is one of two.
    h.mesh(cow).material({ texture: { source: sign, sampling: "nearest" } })
    // @ts-expect-error A sized picture is wrapped whole, not its source's fields.
    h.mesh(cow).material({ texture: { source: sign } })
    h.mesh(cow).material({ texture: { source: field, sampling: "pixelated" }, normalMap: sign })
    // @ts-expect-error A painted slot takes a drawing, not a part.
    Screen(h, { slots: { picture: h.mesh(cow) } })
    // @ts-expect-error A placed slot takes parts, not a drawing.
    Screen(h, { slots: { stand: Video.tags.rect } })
    // @ts-expect-error A slot handed down to a painted slot takes a drawing too.
    Wall(h, { slots: { picture: h.mesh(cow) } })
    // @ts-expect-error A slot handed down to a placed slot takes parts too.
    Wall(h, { slots: { stand: Video.tags.rect } })
    Wall(h, { slots: { picture: Video.tags.rect, stand: h.mesh(cow) } })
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
    // @ts-expect-error A space draws one world.
    h.space(Field(h, {}), Field(h, {}))
    // @ts-expect-error A drawing goes on the surface it paints, not beside the world by name.
    h.space(Field(h, {}), { sign: h.rect })
    // @ts-expect-error A spatial piece isn't a drawing.
    h.group(Cow(h, { props: { x: 1 } }))
    // @ts-expect-error A piece isn't a complete world.
    h.space(Cow(h, { props: { x: 1 } }))
    return h.space(Field(h, {}))
  },
})
it("tracks time requirements through slots", () => {
  // @ts-expect-error Time required by the part supplied in a slot.
  const missing = VideoUI.prerender(Shot, {}, { width: 32, height: 32 })
  expectTypeOf(missing).toBeObject()
})

const blank = e.world.camera(camera).children()
// The compiler and the pixel source must agree before Video can mount them.
export const checkWorldBindings = () => {
  const { source, root, compile } = blank[owner]
  new WorldBindings(source, root, compile)
  const wrong = () => Effect.succeed({ params: { things: [] }, inspect: () => ({}), inputs: [] })
  // @ts-expect-error A world needs a camera, even if it contains no things.
  new WorldBindings(source, root, wrong)
}
const full = e.world
  .camera(camera)
  .children(e.mesh(cow).material({ texture: sign }))
  .environment({ background: "#111111" })
  .children(e.pointLight.style({ color: "#FFFFFF", range: 5 }).position([0, 1, 0]).key("lamp"))
const Ticker = Video.view({
  name: "Ticker",
  reads: { time: Video.Time },
  view: (h) => h.label.children(h.reads.time.age.toFixed(2)),
})
const Themed = Video.view({
  name: "Themed",
  reads: { theme: Component.sharedKey({ name: "Theme", schema: Schema.String }) },
  view: (h) => h.rect.style({ fill: h.reads.theme }),
})
export const checkDrawings = (h: Video.H, flag: boolean) => {
  const span = Space.between([0, 0, 0], [0, 1, 0], 1)
  const herd = e.instances
    .rotation([0, 45, 0])
    .children(Cow(h, { props: { x: 1 } }))
    .placements([span])
  h.space(e.world.camera(camera).children(herd)).shutter({ samples: 2 })
  const still = e.instances.placements([span]).children(e.mesh(cow))
  // @ts-expect-error Static copies cannot add a clock.
  void h.space(e.world.camera(camera).children(still)).shutter
  h.space(flag ? blank : full)
  // @ts-expect-error Reading the time outside a static world cannot produce subframes.
  void h.space(blank).geometry({ width: 100 }).shutter
  // A drawing is inside the world it paints: one that reads the moment is drawn at each sample.
  const ticking = e.plane.material({ texture: Video.texture({ width: 64, height: 32 }, Ticker(h, {})) })
  h.space(blank.children(ticking)).shutter({ samples: 2 })
  const Stage = Space.view({
    name: "Stage",
    slots: ["screen"],
    view: (h) => h.world.camera(camera).children(Screen(h, { slots: { picture: h.slots.screen } })),
  })
  h.space(Stage(h, { slots: { screen: Ticker(h, {}) } })).shutter({ samples: 2 })
  // @ts-expect-error A still drawing in a slot adds no clock.
  void h.space(Stage(h, { slots: { screen: h.rect } })).shutter
  // What a surface's drawing reads is the world's to be given, whatever the key.
  const themed = h.space(
    blank.children(e.plane.material({ texture: Video.texture({ width: 8, height: 8 }, Themed(h, {})) })),
  )
  // @ts-expect-error The drawing's theme isn't among what a frame gives.
  const frame: Video.Content = themed
  const video = e.mesh(cow).material({ texture: sign })
  const poster = Assets.image("Poster", "poster.png")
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
  // @ts-expect-error A coat's keys are exact.
  e.box.material({ coat: { roughness: 0.1, strenght: 1 } })
  // @ts-expect-error An anisotropy's keys are exact.
  e.box.material({ anisotropy: { strength: 1, angle: 90 } })
  // @ts-expect-error A film's keys are exact.
  e.box.material({ iridescence: { thickness: 400, thinnest: 100 } })
  // @ts-expect-error A sheen's keys are exact.
  e.box.material({ sheen: { colour: "white" } })
  // @ts-expect-error So are a named surface's layers.
  e.mesh(cow).materials({ Display: { sheen: { tint: "white" } } })
  // A layer's numbers are its own, and a color a sheen says is a CSS color.
  e.box.material({ anisotropy: { rotation: 90 }, iridescence: { ior: 1.33 }, sheen: { color: "rebeccapurple" } })
  // @ts-expect-error Surface material keys are exact.
  e.mesh(cow).materials({ Display: { color: "red", texure: sign } })
  // A material kept in a variable, and one a helper takes, keep what they hold.
  const chalk: Space.Material = { roughness: 1 }
  const paint: Space.Paint = { texture: sign }
  const plain: Space.Content = e.box.material(chalk)
  const painted: Space.Content<Video.Provided> = e.box.material(paint)
  const overrides = flag ? { Front: { texture: sign } } : { Rear: { texture: poster } }
  h.space(blank.children(e.mesh(cow).materials(overrides)))
  // One drawing can be both a surface's colors and its relief: each is drawn for its use.
  h.space(blank.children(video, e.plane.material({ normalMap: sign })))
  return [frame, plain, painted]
}

const OptionalClock = Space.view({
  name: "OptionalClock",
  reads: { time: { owner: Video.Time, optional: true } },
  view: (h) => h.world.camera(camera).children(h.mesh(cow).position([h.reads.time?.age ?? 0, 0, 0])),
})
export const checkClock = (h: Video.H, wide: Space.Picture<Video.Provided>) => {
  // @ts-expect-error A still cannot promise an animated world to a helper.
  const world: Space.Picture<never, true> = e.world.camera(camera)
  // @ts-expect-error A still part cannot enable shutter sampling through an annotation.
  const part: Space.Content<never, true> = e.box
  void [world, part]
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
  return h.space(e.world.camera(camera).children(herd)).shutter({ samples: 2 })
}

// A slot in a list is read as the slot alone is.
const Listed = Space.view({
  name: "Listed",
  slots: ["picture"],
  view: (h) => h.plane.material({ texture: Video.texture({ width: 64, height: 36 }, [h.slots.picture]) }),
})
const Relay = Space.view({
  name: "Relay",
  slots: ["feed"],
  view: (h) => Listed(h, { slots: { picture: [h.slots.feed, Video.tags.label.children("LIVE")] } }),
})
export const checkListed = (h: Video.H) => [
  Relay(h, { slots: { feed: h.rect } }),
  // @ts-expect-error A list forwarded to a painted slot still requires a video drawing.
  Relay(h, { slots: { feed: e.box } }),
  Listed(h, { slots: { picture: h.rect } }),
  // @ts-expect-error A slot painted with takes a video drawing, in a list too.
  Listed(h, { slots: { picture: e.mesh(cow) } }),
]

// What a surface is painted with is read through every later edit of its material.
interface Repaint {
  readonly texture?: Assets.ImageFile
}
export const checkPaint = (h: Video.H, edit: Repaint, overrides: Record<string, Required<Repaint>>) => {
  const size = { width: 64, height: 32 }
  const Ticker = Video.view({ name: "Ticker", reads: { time: Video.Time }, view: (v) => v.label.children("x") })
  const ticker = Video.texture(size, Ticker(h, {}))
  const png = Assets.image("Png", "a.png")
  const board = e.plane.material({ texture: ticker })
  // @ts-expect-error The drawing reads the clock.
  const direct: Space.Content = board
  // @ts-expect-error An edit that may leave the picture out keeps the drawing.
  const unsafe: Space.Content = board.material(edit)
  // @ts-expect-error An undefined picture keeps the drawing.
  const kept: Space.Content = board.material({ texture: undefined })
  const replaced: Space.Content = board.material({ texture: png })
  const faced = e.mesh(Space.combine([{ name: "Face", mesh: floor }])).materials({ Face: { texture: ticker } })
  // @ts-expect-error Surfaces named at run time may not name the one the drawing is on.
  const loose: Space.Content = faced.materials(overrides)
  const named: Space.Content = faced.materials({ Face: { texture: png } })

  // A helper that takes any picture keeps what the picture reads.
  const Board = <const P extends Space.Paint<unknown>["texture"]>(picture: P) => e.plane.material({ texture: picture })
  const still: Space.Content = Board(png)
  // @ts-expect-error The helper's drawing reads the clock.
  const moving: Space.Content = Board(ticker)
  const timed: Space.Content<Video.Timed> = Board(ticker)
  const Still = (picture: Space.Paint<never>["texture"]): Space.Content => e.plane.material({ texture: picture })
  const Any = (picture: Space.Paint["texture"]): Space.Content<Video.Provided> => e.plane.material({ texture: picture })
  // @ts-expect-error A helper for still pictures takes no drawing that reads the clock.
  Still(ticker)

  const pixels: Space.Texture = { width: 1, height: 1, rgba: new Uint8Array(4) }
  e.plane.material({
    // @ts-expect-error How a picture is sampled is said where the material takes it.
    texture: { width: 1, height: 1, rgba: new Uint8Array(4), sampling: "pixelated" },
  })
  const sized: Video.SizedTexture<unknown> = ticker
  return [
    direct,
    unsafe,
    kept,
    replaced,
    loose,
    named,
    still,
    moving,
    timed,
    Still(png),
    Any(ticker),
    e.plane.material({ texture: pixels }),
    e.plane.material({ texture: { source: pixels, sampling: "pixelated" } }),
    sized,
  ]
}

// A view that owns the casing takes the screen as a part, painted by its caller.
const Monitor = Space.view({
  name: "Monitor",
  props: Schema.Struct({ x: Schema.Finite }),
  slots: ["screen"],
  view: (h) => h.group.position([h.props.x, 0, 0]).children(h.box, h.slots.screen),
})
// A view function takes the picture itself, and keeps what it reads.
const Glass = <const P extends Space.Paint<unknown>["texture"]>(h: Pick<Space.H, "plane">, picture: P) =>
  h.plane.material({ texture: picture, unlit: true })
// A view that makes one drawing of its slot and hands the painted parts on.
const Showroom = Space.view({
  name: "Showroom",
  slots: ["program"],
  view: (h) => {
    const program = Video.texture({ width: 64, height: 32 }, h.slots.program)
    return h.group(
      Monitor(h, { key: "left", props: { x: -1 }, slots: { screen: Glass(h, program) } }),
      Monitor(h, { key: "right", props: { x: 1 }, slots: { screen: Glass(h, program) } }),
    )
  },
})
export const checkHanded = (h: Video.H) => {
  const size = { width: 64, height: 32 }
  const png = Assets.image("Png", "a.png")
  const monitor = <const P extends Space.Paint<unknown>["texture"]>(picture: P) =>
    Monitor(h, { props: { x: 0 }, slots: { screen: Glass(e, picture) } })
  // What the screen shows decides what the monitor needs: a still image, nothing.
  const still: Space.Content = monitor(png)
  // @ts-expect-error A drawing that reads the clock makes the monitor read it.
  const moving: Space.Content = monitor(Video.texture(size, Ticker(h, {})))
  const live = monitor(Video.texture(size, Ticker(h, {})))
  const timed: Space.Content<Video.Timed> = live
  h.space(blank.children(live)).shutter({ samples: 2 })
  // @ts-expect-error A still screen adds no clock.
  void h.space(blank.children(still)).shutter
  // What a drawing reads of its own is the world's to be given, through the monitor too.
  const themed = h.space(blank.children(monitor(Video.texture(size, Themed(h, {})))))
  // @ts-expect-error The drawing's theme isn't among what a frame gives.
  const frame: Video.Content = themed
  // The slot is sized where it's handed on, so the call still says what it takes.
  const shown = Showroom(h, { slots: { program: Ticker(h, {}) } })
  // @ts-expect-error A slot painted with takes a video drawing, when its parts go to other views too.
  Showroom(h, { slots: { program: e.mesh(cow) } })
  return [still, moving, timed, themed, frame, shown]
}

// A shader input carries the same drawing requirements as a regular surface map.
const logo = Space.input.picture("logo", { read: "color" })
const grain = Space.input.picture("grain", { read: "data" })
export const checkShader = (h: Video.H) => {
  const Ink = Space.shader("Ink", {
    params: Schema.Struct({ gain: Schema.Finite }),
    surface: Space.wgsl`surface.color = ${logo.sample}(input.uv).rgb * ${grain.sample}(input.uv).r * params.gain;`,
  })
  const Ticker = Video.view({ name: "InkTime", reads: { time: Video.Time }, view: (v) => v.label.children("x") })
  const images = {
    logo: Video.texture({ width: 16, height: 16 }, Ticker(h, {})),
    grain: Assets.image("Grain", "grain.png"),
  }
  const paint = Ink.with({ gain: 1, ...images })
  const model = e.mesh(cow).materials({ Body: paint })
  h.space(e.world.camera(camera).children(model)).shutter({ samples: 2 })
  // @ts-expect-error The named surface samples a drawing that reads time.
  const still: Space.Content = model
  const cleared: Space.Content = model.materials({ Body: { shader: null } })
  void [still, cleared]
  // @ts-expect-error A shader takes a sized drawing, not an element.
  Ink.with({ gain: 1, logo: h.rect, grain: images.grain })
  // @ts-expect-error A program needs a stage.
  Space.shader("Empty", {})
  Space.shader("Optional", {
    // @ts-expect-error Parameter layout requires a value in every sample.
    params: Schema.Struct({ gain: Schema.optionalKey(Schema.Finite) }),
    surface: Space.wgsl``,
  })
  const extra = { gain: 1, gaim: 2, ...images }
  // @ts-expect-error Check extracted parameter names.
  Ink.with(extra)
  // @ts-expect-error A named input is missing.
  Ink.with({ gain: 1, logo: sign })
  const extraInput = { gain: 1, ...images, grainn: sign }
  // @ts-expect-error Only the declared inputs can be bound, even when extracted.
  Ink.with(extraInput)
  const raw = {
    roughness: 1,
    shader: {
      name: "Ink",
      data: { logo: { kind: "picture", picture: "sign", read: "color", edge: "clamp" } },
      params: { gain: 1 },
      maxDisplacement: 0,
    },
  }
  // @ts-expect-error A captured texture key cannot replace the authored binding.
  e.box.material(raw)
  // @ts-expect-error Mesh assets carry plain materials.
  const invalid: Space.Surface = { triangles: 1, material: raw }
  void invalid
}
