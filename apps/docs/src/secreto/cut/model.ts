// What the cut is at any moment, as its view draws it, and what moves it on: the takes' script (what
// Clac does, said as messages) and the reader (the slate, the cutting table, trying to leave).

import { Schema } from "effect"
import { UiSchema } from "effect/ui"

/** The takes: the home, a guide, an API page and the ruin, the cutting table. */
export const Take = Schema.Literals([1, 2, 3, 4])
export type Take = typeof Take.Type

/** Clac's key poses, each a drawing in /cut/art. */
export const Pose = Schema.Literals([
  "idle",
  "jump",
  "clap",
  "dark",
  "sweet2",
  "bend",
  "wave",
  "show",
  "back",
  "sing",
  "sign",
  "lunge",
  "scheme",
])
export type Pose = typeof Pose.Type

/** A leap to (`x`, `y`), its arc `height` high. */
export const Hop = Schema.Struct({
  /** Each hop its own, so the view plays it once. */
  id: Schema.Int,
  x: Schema.Finite,
  y: Schema.Finite,
  ms: Schema.Int,
  height: Schema.Finite,
})

/** A leap under way, from where he stood: the view arcs from there to where he is now. */
export const Leap = Schema.Struct({
  id: Schema.Int,
  fromX: Schema.Finite,
  fromY: Schema.Finite,
  ms: Schema.Int,
  height: Schema.Finite,
})

export const Clac = Schema.Struct({
  shown: Schema.Boolean,
  /** Where his feet are, in the window. */
  x: Schema.Finite,
  y: Schema.Finite,
  pose: Pose,
  left: Schema.Boolean,
  /** His size: 1 on the page; bigger while he stands in for his own picture. */
  scale: Schema.Finite,
  crowned: Schema.Boolean,
  leap: Schema.NullOr(Leap),
})
export type Clac = typeof Clac.Type

/** The slate before a take: rolled by the reader's click on a page loaded fresh, by itself between takes. */
export const Slate = Schema.Struct({ take: Take, click: Schema.Boolean, rolling: Schema.Boolean, shut: Schema.Boolean })

/** The clips on the cutting table: the site's pieces as a film's. */
export const Clip = Schema.Literals(["title", "home", "docs", "api", "credits"])
export type Clip = typeof Clip.Type

/** The order the site goes in. */
export const inOrder: ReadonlyArray<Clip> = ["title", "home", "docs", "api", "credits"]
/** The order the table deals them in. */
export const dealt: ReadonlyArray<Clip> = ["api", "credits", "home", "title", "docs"]

/** A clip lifted and dragged along the track: where it was, and how far it has gone. */
export const Drag = Schema.Struct({ clip: Clip, x: Schema.Finite, dx: Schema.Finite, moved: Schema.Boolean })

export const Table = Schema.Struct({
  order: Schema.Array(Clip),
  picked: Schema.NullOr(Clip),
  drag: Schema.NullOr(Drag),
  /** The track's width, for where a dragged clip lands. */
  width: Schema.Finite,
  tries: Schema.Int,
  /** Every move made, so the nag waits for a quiet spell after the last. */
  moves: Schema.Int,
  hint: Schema.String,
  solved: Schema.Boolean,
  /** The clip under the playhead as the film rolls. */
  playing: Schema.NullOr(Clip),
  down: Schema.Boolean,
})
export type Table = typeof Table.Type

/** What each page was called, for the clips. */
export const Texts = Schema.Struct({ home: Schema.String, docs: Schema.String, api: Schema.String })

export const Model = Schema.Struct({
  take: Take,
  /** Slates the reader has rolled: the take waits for the next. */
  rolled: Schema.Int,
  slate: Schema.NullOr(Slate),
  flash: Schema.Boolean,
  clac: Clac,
  line: Schema.NullOr(Schema.String),
  /** How far the site has gone to 1930, 0 to 1. */
  ink: Schema.Finite,
  /** Whether the picture holds still in the gate, while the reader aims at something small. */
  steady: Schema.Boolean,
  strip: Schema.Boolean,
  black: Schema.Finite,
  fade: Schema.Boolean,
  ruin: Schema.Boolean,
  texts: Texts,
  table: Schema.NullOr(Table),
  end: Schema.Boolean,
  iris: Schema.Boolean,
  /** How often the reader tried to leave: Clac says so every third time. */
  tries: Schema.Int,
  /** While the cut moves to its next page: the exits it holds shut open for that one move. */
  moving: Schema.Boolean,
})
export type Model = typeof Model.Type

export const CutMessage = UiSchema.TaggedEnum({
  // ——— what the takes do ———
  Showed: { x: Schema.Finite, y: Schema.Finite },
  Hid: {},
  Posed: { pose: Pose },
  Faced: { left: Schema.Boolean },
  Scaled: { scale: Schema.Finite },
  Crowned: {},
  Hopped: { hop: Hop },
  Said: { text: Schema.String },
  Hushed: {},
  Inked: { ink: Schema.Finite },
  Steadied: { steady: Schema.Boolean },
  Stripped: { strip: Schema.Boolean },
  Blacked: { black: Schema.Finite, fade: Schema.Boolean },
  Ruined: { ruin: Schema.Boolean },
  Slated: { slate: Schema.NullOr(Slate) },
  ShutSlate: {},
  Flashed: { flash: Schema.Boolean },
  /** What a page Clac cut was called, for its clip. */
  Named: { page: Schema.Literals(["home", "docs", "api"]), text: Schema.String },
  /** The cut moves on to take `take`'s page. */
  MovedOn: { take: Take },
  /** The page the cut moved to is there. */
  Arrived: {},
  ToTable: {},
  Rolled: { clip: Schema.NullOr(Clip) },
  OffTable: {},
  /** The site is put back together: spliced, and signed. */
  Spliced: {},
  Ended: {},
  Irised: {},
  /** The cut is over: back to the home, as it was. */
  Finished: {},
  // ——— what the reader does ———
  ClickedSlate: {},
  TappedClip: { clip: Clip },
  PressedClip: { clip: Clip, key: Schema.Literals(["Enter", "ArrowLeft", "ArrowRight"]) },
  GrabbedClip: { clip: Clip, x: Schema.Finite },
  DraggedClip: { x: Schema.Finite },
  DroppedClip: {},
  /** The browser took the pointer from a clip being dragged. */
  LostClip: {},
  MeasuredTrack: { width: Schema.Finite },
  /** The table has been quiet a while. */
  Nagged: {},
  /** A way off the page the cut holds shut: a link, or back and forward (`back`). */
  TriedToLeave: { back: Schema.Boolean },
})
export type CutMessage = typeof CutMessage.Type

/** The hints Clac gives at the table, the more tries the plainer. */
export const hints = [
  "A film starts with its title.",
  "And it ends with its credits.\nEven mine.",
  "The takes go in the order I cut them.\nOne. Two. Three.",
  "Title. Home. Docs. API. Credits.\nI'm begging you.",
] as const

/** The tries that get a hint, one each, in order. */
const hinted: ReadonlyArray<number> = [2, 4, 6, 9]

/** The hint for `tries`, or none on a try that gets none. */
export const hintAt = (tries: number) => {
  const at = hinted.indexOf(tries)
  return at < 0 ? undefined : hints[at]
}

/** A quiet spell at the table counts as tries enough for the next hint; past the last, the last again. */
export const nagged = (tries: number) => hinted.find((hint) => hint > tries) ?? tries + 1

/** `order` with `a` and `b` swapped. */
export const swapped = (order: ReadonlyArray<Clip>, a: Clip, b: Clip) =>
  order.map((clip) => (clip === a ? b : clip === b ? a : clip))

/** `order` with `clip` moved to place `to`, the others closing up behind it; as it was if `to` is off the track. */
export const moved = (order: ReadonlyArray<Clip>, clip: Clip, to: number) => {
  const from = order.indexOf(clip)
  if (to === from || to < 0 || to >= order.length) return order
  const rest = order.filter((other) => other !== clip)
  return [...rest.slice(0, to), clip, ...rest.slice(to)]
}

/** Where a clip dragged `dx` from place `from` lands, on a track of `count` clips `width` wide. */
export const landing = (from: number, dx: number, width: number, count: number) => {
  const slot = width / count
  if (slot <= 0) return from
  return Math.max(0, Math.min(count - 1, Math.floor(((from + 0.5) * slot + dx) / slot)))
}

/** How far each clip moves aside while `drag` is over the track: the others make room for it. */
export const aside = (order: ReadonlyArray<Clip>, drag: typeof Drag.Type, width: number) => {
  const from = order.indexOf(drag.clip)
  const to = landing(from, drag.dx, width, order.length)
  const slot = width / order.length
  return new Map(
    order.map((clip, j) => {
      if (clip === drag.clip) return [clip, 0] as const
      if (from < to && j > from && j <= to) return [clip, -slot] as const
      if (from > to && j >= to && j < from) return [clip, slot] as const
      return [clip, 0] as const
    }),
  )
}

/** How many clips are in their place. */
export const inPlace = (order: ReadonlyArray<Clip>) => order.filter((clip, i) => inOrder[i] === clip).length
