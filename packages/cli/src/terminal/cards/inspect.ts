import * as Schema from "effect/Schema"
import * as Scene from "@corte/core/Scene"
import * as Screen from "../screen.ts"
import * as Tui from "../tui.ts"
import { header } from "./parts.ts"

const { palette } = Screen
const { warn } = Tui.marks

/** `corte inspect`: a frame's scene, and what doesn't fit. */
export const Inspect = Schema.TaggedStruct("Inspect", {
  file: Schema.String,
  frame: Schema.Int,
  fps: Schema.Finite,
  width: Schema.Int,
  height: Schema.Int,
  version: Schema.Int,
  root: Scene.Node,
  unfit: Schema.Array(Schema.String),
})

const isNode = Schema.is(Scene.Node)
const isList = Schema.is(Schema.Array(Schema.Unknown))
// What a source of pixels draws with: its own nodes, drawn first to pixels under a name.
const isInput = Schema.is(
  Schema.Struct({
    name: Schema.String,
    width: Schema.Finite,
    height: Schema.Finite,
    children: Schema.Array(Schema.Unknown),
  }),
)

/** What a node holds: other nodes, and a source's inputs, each holding nodes of its own. */
type Held =
  | { readonly _tag: "Node"; readonly node: Scene.Node }
  | {
      readonly _tag: "Input"
      readonly name: string
      readonly width: number
      readonly height: number
      readonly held: ReadonlyArray<Held>
    }

// What a value holds: a child, or a list of children, of a mask's nodes or of a source's inputs.
const heldIn = (item: unknown): ReadonlyArray<Held> => {
  if (isNode(item)) return [{ _tag: "Node", node: item }]
  if (!isList(item)) return []
  return item.flatMap((each): ReadonlyArray<Held> => {
    if (isNode(each)) return [{ _tag: "Node", node: each }]
    if (isInput(each)) {
      const { name, width, height } = each
      return [{ _tag: "Input", name, width, height, held: each.children.flatMap(heldIn) }]
    }
    return []
  })
}

const hexColor = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

// A value of a node, short: a number to a tenth, a colour with a swatch, text quoted.
const shortly = <M>(h: Tui.H<M>, key: string, item: unknown) => {
  if (typeof item === "number") return [Tui.dim(h, `${key} `), Tui.value(h, tenth(item))]
  if (typeof item === "string" && hexColor.test(item)) {
    const full = item.length === 4 ? item.replaceAll(/[0-9a-f]/gi, "$&$&") : item
    return [Tui.dim(h, `${key} `), h.span.style({ fg: full }).children("■"), Tui.value(h, item)]
  }
  if (typeof item === "string") {
    return key === "text"
      ? [Tui.fg(h, palette.amber, JSON.stringify(Screen.fit(item, 40)))]
      : [Tui.dim(h, `${key} `), Tui.value(h, Screen.fit(item, 30))]
  }
  if (typeof item === "boolean") return [Tui.dim(h, `${key} `), Tui.value(h, String(item))]
  const flat = flatly(item)
  if (flat !== undefined) return [Tui.dim(h, `${key} `), Tui.value(h, flat)]
  return [Tui.dim(h, `${key} `), Tui.fg(h, palette.faint, "…")]
}

const tenth = (value: number) => String(Math.round(value * 10) / 10)

// A small record of plain values, on one line: a point as `640, 390`, the rest as `gap 8, align center`.
const flatly = (item: unknown): string | undefined => {
  if (typeof item !== "object" || item === null || Array.isArray(item)) return undefined
  const entries = Object.entries(item)
  if (entries.length === 0 || entries.length > 4) return undefined
  const plain = entries.map(([key, value]) =>
    typeof value === "number" ? [key, tenth(value)] : typeof value === "string" ? [key, value] : undefined,
  )
  if (plain.some((entry) => entry === undefined)) return undefined
  const pairs = plain.filter((entry) => entry !== undefined)
  const keys = pairs.map(([key]) => key).join(",")
  if (keys === "x,y") return pairs.map(([, value]) => value).join(", ")
  return pairs.map(([key, value]) => `${key} ${value}`).join(", ")
}

/** A scene as a tree, each node with its own values, as `corte inspect` shows it. */
const tree = <M>(h: Tui.H<M>, root: Scene.Node) => {
  const lines: Array<ReturnType<typeof Tui.line<M>>> = []
  const walk = (held: Held, prefix: string, last: boolean, top: boolean) => {
    const branch = Tui.fg(h, palette.faint, prefix + (top ? "" : last ? "└─ " : "├─ "))
    const inner = top ? "" : prefix + (last ? "   " : "│  ")
    const under = held._tag === "Input" ? held.held : Object.values(held.node).flatMap((item: unknown) => heldIn(item))
    if (held._tag === "Input") {
      lines.push(
        Tui.line(h).children(
          branch,
          Tui.dim(h, "input "),
          Tui.value(h, held.name),
          Tui.dim(h, `  ${held.width}×${held.height}`),
        ),
      )
    } else {
      const own = Object.entries(held.node).flatMap(([key, item]: readonly [string, unknown]) =>
        key === "_tag" || heldIn(item).length > 0 ? [] : ["  ", ...shortly(h, key, item)],
      )
      lines.push(Tui.line(h).children(branch, Tui.strong(h, palette.cyan, held.node._tag), ...own))
    }
    under.forEach((each, index) => walk(each, inner, index === under.length - 1, false))
  }
  walk({ _tag: "Node", node: root }, "", true, true)
  return lines
}

export const inspect = <M>(h: Tui.H<M>, facts: typeof Inspect.Type, width: number) => [
  header(
    h,
    width,
    "inspect",
    facts.file,
    `frame ${facts.frame} · ${Screen.timecode(facts.frame, facts.fps)} · ${facts.width}×${facts.height} · scene IR v${facts.version}`,
  ),
  Tui.blank(h),
  ...tree(h, facts.root),
  ...(facts.unfit.length === 0
    ? []
    : [
        Tui.blank(h),
        ...facts.unfit.flatMap((each) =>
          Tui.wrapped(h, width, [warn(h), " "], 2, each, (row) => Tui.fg(h, palette.amber, row)),
        ),
      ]),
]
