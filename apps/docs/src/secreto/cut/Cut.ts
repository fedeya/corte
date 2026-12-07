// `?corte=cut`: the secret path's last door. Clac cuts the real site apart, page by page, and the
// reader splices it back on a cutting table (takes.ts runs it). This is the cut as the reader sees
// it: Clac and what he says, the slate, the 1930 film over the site, the table, the end. The site's
// way out is held shut while it runs, the Router's own block: a link does nothing, back and forward
// are undone, and Clac says so.

import { Command, Component, Mount, Router, Subscription } from "effect/ui"
import { Html } from "effect/ui/html"
import { Effect, Layer, Queue, Schema, Stream } from "effect"
import { SiteRoute } from "../../routes.ts"
import { Secreto, splice } from "../Secret.ts"
import {
  aside,
  type Clip,
  CutMessage,
  dealt,
  hintAt,
  hints,
  nagged,
  inOrder,
  inPlace,
  landing,
  Model,
  moved,
  Pose,
  swapped,
  type Table,
  Take,
} from "./model.ts"
import { routeOf } from "./door.ts"
import { CutSound } from "./sound.ts"
import { Workbench } from "./takes.ts"
import styles from "./Cut.module.css"

/** A sound the reader's hands make at the table. */
const Cue = Schema.Literals(["pick", "tape", "lift", "bell"])

/** Plays the table's sounds, one after another, as the reader moves the clips. */
export class CueCut extends Command.Service<CueCut>()("secreto/CueCut", { args: { cues: Schema.Array(Cue) } }) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sound = yield* CutSound
      const play = (cue: typeof Cue.Type) => {
        switch (cue) {
          case "pick":
            return sound.play("tock", { gain: 0.5, rate: 1.3 })
          case "tape":
            return sound.tape
          case "lift":
            return sound.play("slide-up", { gain: 0.2, rate: 1.5 })
          case "bell":
            return sound.play("bell", { gain: 0.6 })
        }
      }
      return ({ cues }) => Effect.forEach(cues, play, { discard: true })
    }),
  )
}

const labels: Record<Clip, string> = {
  title: "Title",
  home: "Take 1 · Home",
  docs: "Take 2 · Docs",
  api: "Take 3 · API",
  credits: "Credits",
}

const scenes: Record<Take, string> = { 1: "home", 2: "docs", 3: "api", 4: "table" }

const quiet = { shown: false, x: 0, y: 0, pose: "idle" as const, left: false, scale: 1, crowned: false, leap: null }

/** The table with its order changed to `order`: solved, or one more try, and Clac's hint on some. */
const reordered = (model: Model, table: Table, order: ReadonlyArray<Clip>): Model => {
  if (order.join() === table.order.join()) return { ...model, table: { ...table, picked: null, drag: null } }
  const solved = order.join() === inOrder.join()
  const tries = solved ? table.tries : table.tries + 1
  const hint = hintAt(tries)
  return {
    ...model,
    line: solved ? null : (hint ?? model.line),
    table: {
      ...table,
      order,
      picked: null,
      drag: null,
      tries,
      moves: table.moves + 1,
      solved,
      hint: `${inPlace(order)} of 5 in place`,
    },
  }
}

export const CutNoDeps = Html.component({
  name: "Cut",
  props: Schema.Struct({ take: Take }),
  model: Model,
  message: CutMessage,
  reads: { secreto: Secreto },
}).make({
  init: ($) => ({
    take: $.props.take,
    rolled: 0,
    slate: null,
    flash: false,
    clac: quiet,
    line: null,
    ink: 0,
    steady: false,
    strip: false,
    black: 0,
    fade: false,
    ruin: false,
    texts: { home: "Give your agent a film studio.", docs: "Getting started", api: "Cut" },
    table: null,
    end: false,
    iris: false,
    tries: 0,
    moving: false,
  }),
  update: {
    Showed: ($, { x, y }) => $.evolve({ clac: (clac) => ({ ...clac, shown: true, x, y, leap: null }) }),
    Hid: ($) => $.evolve({ clac: (clac) => ({ ...clac, shown: false, leap: null }), line: null }),
    Posed: ($, { pose }) => $.evolve({ clac: (clac) => ({ ...clac, pose }) }),
    Faced: ($, { left }) => $.evolve({ clac: (clac) => ({ ...clac, left }) }),
    Scaled: ($, { scale }) => $.evolve({ clac: (clac) => ({ ...clac, scale }) }),
    Crowned: ($) => $.evolve({ clac: (clac) => ({ ...clac, crowned: true }) }),
    Hopped: ($, { hop }) =>
      $.evolve({
        clac: (clac) => ({
          ...clac,
          x: hop.x,
          y: hop.y,
          leap: { id: hop.id, fromX: clac.x, fromY: clac.y, ms: hop.ms, height: hop.height },
        }),
      }),
    Said: ($, { text }) => $.evolve({ line: text }),
    Hushed: ($) => $.evolve({ line: null }),
    Inked: ($, { ink }) => $.evolve({ ink }),
    Steadied: ($, { steady }) => $.evolve({ steady }),
    Stripped: ($, { strip }) => $.evolve({ strip }),
    Blacked: ($, { black, fade }) => $.evolve({ black, fade }),
    Ruined: ($, { ruin }) => $.evolve({ ruin }),
    Slated: ($, { slate }) => $.evolve({ slate }),
    ShutSlate: ($) => $.evolve({ slate: (slate) => (slate === null ? null : { ...slate, rolling: true, shut: true }) }),
    Flashed: ($, { flash }) => $.evolve({ flash }),
    Named: ($, { page, text }) => {
      const named = text.trim().replaceAll(/\s+/g, " ").slice(0, 60)
      return named === "" ? $.model : $.evolve({ texts: (texts) => ({ ...texts, [page]: named }) })
    },
    // The block opens for this one move, and shuts again once the page is there.
    MovedOn: ($, { take }) =>
      $.evolve({ take, moving: true }).run(
        Router.replace(SiteRoute, routeOf(take)).pipe(Command.map(() => CutMessage.Arrived())),
      ),
    Arrived: ($) => $.evolve({ moving: false }),
    ToTable: ($) =>
      $.evolve({
        table: {
          order: dealt,
          picked: null,
          drag: null,
          width: 0,
          tries: 0,
          moves: 0,
          hint: "",
          solved: false,
          playing: null,
          down: false,
        },
      }),
    Rolled: ($, { clip }) => $.evolve({ table: (table) => (table === null ? null : { ...table, playing: clip }) }),
    OffTable: ($) => $.evolve({ table: (table) => (table === null ? null : { ...table, down: true, playing: null }) }),
    Spliced: ($) => $.run(Secreto.set(splice($.reads.secreto))),
    Ended: ($) => $.evolve({ end: true }),
    Irised: ($) => $.evolve({ iris: true }),
    // Over: the block lifts for good, and the reader is back on the home, as it was.
    Finished: ($) => $.evolve({ moving: true }).run(Router.replace(SiteRoute, SiteRoute.Home()).pipe(Command.asNoop)),

    ClickedSlate: ($) =>
      $.model.slate === null || !$.model.slate.click || $.model.slate.rolling
        ? $.model
        : $.evolve({ rolled: (rolled) => rolled + 1, slate: { ...$.model.slate, rolling: true } }),
    // A tap, a click or Enter: pick the clip, put it back, or swap it with the one picked.
    TappedClip: ($, { clip }) => {
      const { model, cues } = tap($.model, clip)
      return cues.length === 0 ? $.evolve(model) : $.evolve(model).run(CueCut.make({ cues }))
    },
    // An arrow: the clip one place along.
    PressedClip: ($, { clip, key }) => {
      const table = $.model.table
      if (table === null || table.solved) return $.model
      const to = table.order.indexOf(clip) + (key === "ArrowLeft" ? -1 : 1)
      const { model, cues } = reorder($.model, { ...table, picked: null }, moved(table.order, clip, to))
      return cues.length === 0 ? $.evolve(model) : $.evolve(model).run(CueCut.make({ cues }))
    },
    GrabbedClip: ($, { clip, x }) => {
      const table = $.model.table
      if (table === null || table.solved) return $.model
      return $.evolve({ table: { ...table, drag: { clip, x, dx: 0, moved: false } } })
    },
    DraggedClip: ($, { x }) => {
      const table = $.model.table
      if (table === null || table.drag === null) return $.model
      const dx = x - table.drag.x
      // A press that hasn't gone far is still a tap.
      if (!table.drag.moved && Math.abs(dx) < 8) return $.model
      const lifting = !table.drag.moved
      const next = $.evolve({ table: { ...table, picked: null, drag: { ...table.drag, dx, moved: true } } })
      return lifting ? next.run(CueCut.make({ cues: ["lift"] })) : next
    },
    DroppedClip: ($) => {
      const table = $.model.table
      if (table === null || table.drag === null) return $.model
      const { clip, dx, moved: dragged } = table.drag
      const rest = { ...table, drag: null }
      const { model, cues } = dragged
        ? reorder(
            $.model,
            rest,
            moved(table.order, clip, landing(table.order.indexOf(clip), dx, table.width, table.order.length)),
          )
        : tap({ ...$.model, table: rest }, clip)
      return cues.length === 0 ? $.evolve(model) : $.evolve(model).run(CueCut.make({ cues }))
    },
    // The browser took the pointer: the clips stay as they were.
    LostClip: ($) => $.evolve({ table: (table) => (table === null ? null : { ...table, drag: null }) }),
    MeasuredTrack: ($, { width }) => $.evolve({ table: (table) => (table === null ? null : { ...table, width }) }),
    Nagged: ($) => {
      const table = $.model.table
      if (table === null || table.solved) return $.model
      const tries = nagged(table.tries)
      return $.evolve({ table: { ...table, tries }, line: hintAt(tries) ?? hints.at(-1) ?? null })
    },
    TriedToLeave: ($, { back }) => {
      const tries = $.model.tries + 1
      if (!$.model.clac.shown) return $.evolve({ tries })
      if (back) return $.evolve({ tries, line: "There's no going back.\nOnly cutting." })
      return $.evolve({
        tries,
        line: tries % 3 === 1 ? (tries < 3 ? "No leaving.\nI cut the exits." : "Still no.") : $.model.line,
      })
    },
  },
  subscriptions: ({ model: { moving, table } }) => [
    // The site's exits, shut while the cut runs: open only for its own moves.
    !moving && Router.blocked("cut", (attempt) => CutMessage.TriedToLeave({ back: attempt._tag === "Go" })),
    table !== null &&
      !table.solved &&
      Subscription.make("nag", `${table.moves}:${table.tries}`, () =>
        Stream.fromEffect(Effect.as(Effect.sleep("11 seconds"), CutMessage.Nagged())),
      ),
  ],
  view: (h, model) => {
    const { clac, table, slate } = model
    return (
      h.div
        .class(table === null || table.down ? styles.cut : `${styles.cut} ${styles.tabled}`)
        .attrs({ popover: "manual", style: `--level:${model.ink};--black:${model.black};--s:${clac.scale}` })
        .onMount(Dress({ paper: model.ink >= 0.5, strip: model.strip, ruin: model.ruin }))
        // Only the picture is hidden from assistive technology: what Clac says, the slate, the table
        // and the end are there for every reader, as the cut holds the way out shut until they're done.
        .children(
          h.div.key("drain").class(styles.drain).attr("aria-hidden", "true").children(),
          model.ruin ? h.div.key("spot").class(styles.spot).attr("aria-hidden", "true").children() : null,
          h.div
            .key("bench")
            .class(styles.bench)
            .attr("aria-hidden", "true")
            .onMount(Workbench({ take: model.take, rolled: model.rolled, solved: table?.solved === true })),
          Actor(h, clac),
          model.line === null || !clac.shown ? null : Bubble(h, clac, model.line),
          h.div
            .key("film")
            .class(styles.film)
            .attr("aria-hidden", "true")
            .onMount(Film({ level: model.ink, weave: !model.steady, ruin: model.ruin })),
          h.div
            .key("black")
            .class(model.fade ? `${styles.black} ${styles.fade}` : styles.black)
            .attr("aria-hidden", "true")
            .children(),
          h.div
            .key("strip")
            .class(model.strip ? `${styles.strip} ${styles.on}` : styles.strip)
            .attr("aria-hidden", "true")
            .onMount(Celluloid()),
          slate === null ? null : Slate(h, slate),
          model.flash ? h.div.key("flash").class(styles.flash).attr("aria-hidden", "true").children() : null,
          table === null ? null : TableView(h, table, model.texts),
          model.end
            ? h.div
                .key("end")
                .class(`${styles.end} ${styles.stage}`)
                .children(
                  h.div.children(h.b.children("The End"), h.small.children("corte cut --site · projectionist: you")),
                )
            : null,
          model.iris ? h.div.key("iris").class(styles.iris).attr("aria-hidden", "true").children() : null,
        )
    )
  },
})

/** The model after the reader's hand, and the sounds it makes. */
interface Handled {
  readonly model: Model
  readonly cues: ReadonlyArray<typeof Cue.Type>
}

/** The clips put in `order`, with the sound of it: tape, and the bell once the film is in order. */
const reorder = (model: Model, table: Table, order: ReadonlyArray<Clip>): Handled => {
  const next = reordered(model, table, order)
  if (next.table?.moves === table.moves) return { model: next, cues: [] }
  return { model: next, cues: next.table?.solved === true ? ["tape", "bell"] : ["tape"] }
}

/** A tap on `clip`: picked, put back, or swapped with the one picked. */
const tap = (model: Model, clip: Clip): Handled => {
  const table = model.table
  if (table === null || table.solved) return { model, cues: [] }
  if (table.picked === null) return { model: { ...model, table: { ...table, picked: clip } }, cues: ["pick"] }
  if (table.picked === clip) return { model: { ...model, table: { ...table, picked: null } }, cues: [] }
  return reorder(model, table, swapped(table.order, table.picked, clip))
}

// ——— the view's parts ———

/** Clac, in every pose at once and only one shown, so a change of pose never waits for a drawing. */
const Actor = <M>(h: Html.H<M>, clac: typeof Model.Type.clac) => {
  const { leap } = clac
  const arc =
    leap === null
      ? ""
      : `;--fx:${leap.fromX}px;--fy:${leap.fromY}px;--mx:${(leap.fromX + clac.x) / 2}px;--my:${Math.min(leap.fromY, clac.y) - leap.height}px;--ms:${leap.ms}ms`
  return h.div
    .key("clac")
    .attr("aria-hidden", "true")
    .class(
      [
        styles.clac,
        clac.shown ? "" : styles.hidden,
        leap === null ? "" : leap.id % 2 === 0 ? styles.hopping : styles.hoppingAgain,
        clac.crowned ? styles.crowned : "",
      ]
        .filter((name) => name !== "")
        .join(" "),
    )
    .attr("style", `--x:${clac.x}px;--y:${clac.y}px${arc}`)
    .children(
      h.div
        .class(
          [
            styles.flip,
            clac.left ? styles.left : "",
            leap === null ? "" : leap.id % 2 === 0 ? styles.landing : styles.landingAgain,
          ]
            .filter((name) => name !== "")
            .join(" "),
        )
        .children(
          ...Pose.literals.map((pose) =>
            h.img
              .key(pose)
              .class(pose === clac.pose ? `${styles.pose} ${styles.on}` : styles.pose)
              .attrs({ src: `/cut/art/clac-${pose}.svg`, alt: "", decoding: "async" }),
          ),
        ),
      h.img.class(styles.beret).attrs({ src: "/cut/art/beret.svg", alt: "" }),
    )
}

/** His speech bubble: over his head, or beside him when his head is near the top. */
const Bubble = <M>(h: Html.H<M>, clac: typeof Model.Type.clac, line: string) => {
  const high = clac.y - 178 * clac.scale < 150
  const style = high
    ? `left:min(calc(${clac.x}px + var(--cw) / 2 - 4px), calc(100vw - 310px));top:max(70px, calc(${clac.y}px - var(--ch)))`
    : `left:clamp(160px, ${clac.x}px, calc(100vw - 180px));top:calc(${clac.y}px - var(--ch) + ${clac.crowned ? -14 : 6}px)`
  return h.p
    .key("bubble")
    .class(high ? styles.bubble : `${styles.bubble} ${styles.above}`)
    .attr("style", style)
    .children(line)
}

const Slate = (h: Html.H<CutMessage>, slate: NonNullable<typeof Model.Type.slate>) =>
  h.button
    .key(`slate-${slate.take}`)
    .class(slate.click ? `${styles.slate} ${styles.stage}` : `${styles.slate} ${styles.quick} ${styles.stage}`)
    .attrs({ type: "button", "aria-label": "Roll the take" })
    .on("click", CutMessage.ClickedSlate())
    .children(
      h.span
        .class(styles.board)
        .children(
          h.span.class(slate.shut ? `${styles.stick} ${styles.shut}` : styles.stick).children(),
          h.span
            .class(styles.slateBody)
            .children(
              h.span
                .class(styles.slateRow)
                .children(
                  h.span.children(h.small.children("PROD."), h.b.children("corte")),
                  h.span.children(h.small.children("SCENE"), h.b.children(scenes[slate.take])),
                  h.span.children(h.small.children("TAKE"), h.b.children(String(slate.take))),
                ),
              h.span.class(styles.command).children(h.i.children("$ "), "corte cut --site"),
              h.span.class(styles.go).children(slate.click && !slate.rolling ? "click to roll" : "rolling"),
            ),
        ),
    )

const TableView = (h: Html.H<CutMessage>, table: Table, texts: typeof Model.Type.texts) => {
  const shifts = table.drag !== null && table.drag.moved ? aside(table.order, table.drag, table.width) : undefined
  const playing = table.playing === null ? -1 : table.order.indexOf(table.playing)
  return h.div
    .key("table")
    .class(table.down ? `${styles.table} ${styles.down} ${styles.stage}` : `${styles.table} ${styles.stage}`)
    .attrs({ "data-cut-table": "", role: "group", "aria-label": "The cutting table" })
    .children(
      h.div
        .class(styles.tableHead)
        .children(
          h.b.children("The cutting table"),
          h.span.children(h.i.children("drag a clip onto its place · or "), "tap two to swap"),
        ),
      h.div
        .class(styles.track)
        .onMount(Measure().pipe(Mount.map((width) => CutMessage.MeasuredTrack({ width }))))
        .children(
          ...table.order.map((clip) => {
            const drag = table.drag?.clip === clip && table.drag.moved ? table.drag : null
            const shift = shifts?.get(clip) ?? 0
            return (
              h.button
                .key(clip)
                .class(
                  [
                    styles.clip,
                    drag === null ? "" : styles.lift,
                    table.picked === clip ? styles.picked : "",
                    table.playing === clip ? styles.lit : "",
                    table.solved ? styles.taped : "",
                  ]
                    .filter((name) => name !== "")
                    .join(" "),
                )
                .attrs({
                  type: "button",
                  "aria-label": `${labels[clip]}: Enter to pick or swap, arrows to move`,
                  "aria-pressed": table.picked === clip ? "true" : "false",
                  style:
                    drag !== null
                      ? `transform:translate(${drag.dx}px,-12px) rotate(${Math.max(-4, Math.min(4, drag.dx / 40))}deg)`
                      : shift !== 0
                        ? `transform:translateX(${shift}px)`
                        : "",
                })
                .on("pointerdown", ({ x }) => CutMessage.GrabbedClip({ clip, x }), {
                  capturePointer: true,
                  preventDefault: true,
                })
                .on("pointermove", ({ x }) => CutMessage.DraggedClip({ x }))
                .on("pointerup", () => CutMessage.DroppedClip())
                .on("pointercancel", () => CutMessage.LostClip())
                // A click no pointer made: Enter, Space, or assistive technology pressing the
                // button. A pointer's tap is the press above, so it isn't taken twice.
                .on("click", ({ pointerType }) => (pointerType === "" ? CutMessage.TappedClip({ clip }) : undefined))
                // Only the keys it answers: Tab still moves along the clips.
                .on(
                  "keydown",
                  ({ key }) =>
                    key === "ArrowLeft" || key === "ArrowRight" ? CutMessage.PressedClip({ clip, key }) : undefined,
                  { preventDefault: true },
                )
                .children(
                  h.small.children(labels[clip]),
                  clip === "title"
                    ? h.span.children(h.img.attrs({ src: "/brand/clac-icon.png", alt: "" }), "corte")
                    : h.span.children(clip === "credits" ? "The End" : texts[clip]),
                )
            )
          }),
          playing < 0
            ? null
            : h.span
                .key(`playhead-${playing}`)
                .class(styles.playhead)
                .attr("style", `--from:${playing * 20}%;--to:calc(${(playing + 1) * 20}% - 3px)`)
                .children(),
        ),
      h.p.class(styles.hint).children(table.hint),
    )
}

// ——— the mounts on the page ———

/**
 * Lifts the cut into the browser's top layer, as Effect UI's dialogs are, so nothing done to the
 * site under it (its weave in the gate, its ruin) moves or hides it; and marks the page for what the
 * cut does to all of it: gone to paper, its scrollbar a strip of film, a ruin.
 */
const Dress = Mount.makeStream(
  "CutDress",
  { args: { paper: Schema.Boolean, strip: Schema.Boolean, ruin: Schema.Boolean } },
  (node: HTMLElement, args, changes) =>
    Stream.callback<never>(() =>
      Effect.gen(function* () {
        node.showPopover()
        yield* Effect.addFinalizer(() => Effect.sync(() => node.isConnected && node.hidePopover()))
        const html = document.documentElement
        const dress = (next: typeof args) => {
          html.toggleAttribute("data-cut-paper", next.paper)
          html.toggleAttribute("data-cut-strip", next.strip)
          html.toggleAttribute("data-cut-ruin", next.ruin)
        }
        dress(args)
        yield* Effect.addFinalizer(() => Effect.sync(() => dress({ paper: false, strip: false, ruin: false })))
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => dress(next))).pipe(Effect.forkScoped)
      }),
    ),
)

/**
 * 1930 over the site, at twelve frames a second: grain, the lamp's flicker, the picture weaving in
 * the gate, and the headings gone to 1930 boiling. Still, for a reader who asked for less motion.
 */
const Film = Mount.makeStream(
  "CutFilm",
  { args: { level: Schema.Finite, weave: Schema.Boolean, ruin: Schema.Boolean } },
  (node: HTMLElement, args, changes) =>
    Stream.callback<never>(() =>
      Effect.gen(function* () {
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
        let { level, weave, ruin } = args
        const tiles: Array<string> = []
        for (let k = 0; k < 5; k++) {
          const canvas = document.createElement("canvas")
          canvas.width = 200
          canvas.height = 200
          const context = canvas.getContext("2d")
          if (context === null) continue
          const image = context.createImageData(200, 200)
          for (let i = 0; i < image.data.length; i += 4) {
            const v = 150 + Math.random() * 105
            image.data[i] = v
            image.data[i + 1] = v * 0.98
            image.data[i + 2] = v * 0.93
            image.data[i + 3] = Math.random() < 0.5 ? 255 : 0
          }
          context.putImageData(image, 0, 0)
          context.fillStyle = "rgba(20,16,10,.8)"
          for (let d = 0; d < 6; d++) {
            context.fillRect(Math.random() * 200, Math.random() * 200, 1 + Math.random() * 2, 1 + Math.random() * 2)
          }
          if (k === 2) context.fillRect(70 + Math.random() * 60, 0, 1, 200)
          tiles.push(`url(${canvas.toDataURL()})`)
        }
        const grain = document.createElement("div")
        grain.className = styles.grain
        const flicker = document.createElement("div")
        flicker.className = styles.flicker
        // The boiling line, for headings gone to 1930.
        const defs = document.createElementNS("http://www.w3.org/2000/svg", "svg")
        defs.setAttribute("class", styles.defs)
        const filter = document.createElementNS("http://www.w3.org/2000/svg", "filter")
        filter.id = "cut-boil"
        for (const [name, value] of [
          ["x", "-2%"],
          ["y", "-2%"],
          ["width", "104%"],
          ["height", "104%"],
        ]) {
          filter.setAttribute(name ?? "", value ?? "")
        }
        const noise = document.createElementNS("http://www.w3.org/2000/svg", "feTurbulence")
        noise.setAttribute("type", "fractalNoise")
        noise.setAttribute("baseFrequency", "0.035")
        noise.setAttribute("numOctaves", "2")
        noise.setAttribute("seed", "1")
        const displace = document.createElementNS("http://www.w3.org/2000/svg", "feDisplacementMap")
        displace.setAttribute("in", "SourceGraphic")
        displace.setAttribute("scale", "2.2")
        filter.append(noise, displace)
        defs.append(filter)
        node.append(defs, grain, flicker)
        const app = () => document.getElementById("app")
        let frame = 0
        const tick = () => {
          frame++
          if (level <= 0) {
            grain.style.opacity = "0"
            flicker.style.opacity = "0"
            app()?.style.removeProperty("translate")
            return
          }
          grain.style.backgroundImage = tiles[still ? 0 : frame % tiles.length] ?? ""
          if (!still) grain.style.backgroundPosition = `${Math.random() * 200}px ${Math.random() * 200}px`
          // On the ruin's black, light grain reads as static: a film's, it stays faint there.
          grain.style.opacity = String(level * (ruin ? 0.22 : 1) * (still ? 0.55 : 0.5 + Math.random() * 0.12))
          flicker.style.opacity = still ? "0" : String(level * Math.random() * 0.09)
          const site = app()
          if (site !== null) {
            const k = level * level
            site.style.translate =
              weave && !still
                ? `${((Math.random() - 0.5) * 2.2 * k).toFixed(2)}px ${((Math.random() - 0.5) * 3 * k).toFixed(2)}px`
                : ""
          }
          if (!still && document.querySelector("[data-cut-inked]") !== null) {
            noise.setAttribute("seed", String((frame % 4) + 1))
          }
        }
        const timer = setInterval(tick, 1000 / 12)
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            clearInterval(timer)
            app()?.style.removeProperty("translate")
            node.replaceChildren()
          }),
        )
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            level = next.level
            weave = next.weave
            ruin = next.ruin
          }),
        ).pipe(Effect.forkScoped)
      }),
    ),
)

/** The celluloid scrollbar: its thumb a frame of film, numbered, where the page is. */
const Celluloid = Mount.makeStream("CutCelluloid", {}, (node: HTMLElement) =>
  Stream.callback<never>(() =>
    Effect.gen(function* () {
      const thumb = document.createElement("span")
      thumb.className = styles.thumb
      node.append(thumb)
      const place = () => {
        const vh = window.innerHeight
        const max = Math.max(1, document.documentElement.scrollHeight - vh)
        const y = window.scrollY
        const height = Math.max(34, (vh / (max + vh)) * vh)
        thumb.style.height = `${height}px`
        thumb.style.transform = `translateY(${(y / max) * (vh - height)}px)`
        node.style.backgroundPositionY = `${-y * 0.6}px`
        thumb.textContent = String(Math.floor(y / 40)).padStart(4, "0")
      }
      place()
      window.addEventListener("scroll", place, { passive: true })
      window.addEventListener("resize", place)
      const timer = setInterval(place, 500)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          window.removeEventListener("scroll", place)
          window.removeEventListener("resize", place)
          clearInterval(timer)
          node.replaceChildren()
        }),
      )
    }),
  ),
)

/** The track's width, as it changes: where a dragged clip lands depends on it. */
const Measure = Mount.makeStream("CutMeasure", {}, (node: HTMLElement) =>
  Stream.callback<number>((queue) =>
    Effect.gen(function* () {
      const observer = new ResizeObserver(() => Queue.offerUnsafe(queue, node.clientWidth))
      observer.observe(node)
      Queue.offerUnsafe(queue, node.clientWidth)
      yield* Effect.addFinalizer(() => Effect.sync(() => observer.disconnect()))
    }),
  ),
)

/** The cut, with its sound. */
export const Cut = CutNoDeps.pipe(Component.provide(Layer.provideMerge(CueCut.layer, CutSound.layer)))
