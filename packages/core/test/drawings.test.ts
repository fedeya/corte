import { describe, expect, it } from "@effect/vitest"
import { Scene } from "corte-video"
import * as Drawings from "../src/render/drawings.ts"

// A frame with only some nodes showing, each where the whole frame puts it: what `corte motion`
// draws each drawing of a view from.

const fox = Scene.Rect({ key: "fox", width: 40, height: 40, fill: "#E8543A" })
const tree = Scene.Rect({ key: "tree", width: 20, height: 80, fill: "#3C5A3A" })

describe("only", () => {
  it("fades out what isn't shown, keeps it laid out, and strips the paint of the groups around what is", () => {
    const stage = Scene.Group({ fill: "#202020", children: [tree, fox] })
    const frame = Scene.Frame({ width: 200, height: 100, root: Scene.Group({ fill: "#000000", children: [stage] }) })
    const { root } = Drawings.only(frame, new Set([fox]))
    expect(root.fill).toBeUndefined()
    const [kept] = root.children
    expect(kept).toMatchObject({ _tag: "Group", children: [{ key: "tree", opacity: 0 }, fox] })
    expect(kept?._tag === "Group" ? kept.fill : "not a group").toBeUndefined()
  })

  it("keeps the root whole when it's what's shown", () => {
    const root = Scene.Group({ fill: "#000000", children: [tree, fox] })
    const frame = Scene.Frame({ width: 200, height: 100, root })
    expect(Drawings.only(frame, new Set([root])).root).toBe(root)
  })

  it("keeps a group whole when its mask holds what's shown: what the mask reveals is what it draws", () => {
    const hole = Scene.Ellipse({ key: "hole", width: 60, height: 60, fill: "#FFFFFF" })
    const masked = Scene.Group({ mask: [Scene.Group({ children: [hole] })], children: [tree, fox] })
    const frame = Scene.Frame({ width: 200, height: 100, root: Scene.Group({ children: [masked, tree] }) })
    const { root } = Drawings.only(frame, new Set([hole]))
    expect(root.children[0]).toBe(masked)
    expect(root.children[1]).toMatchObject({ key: "tree", opacity: 0 })
  })

  it("shows nothing when nothing in it is shown", () => {
    const frame = Scene.Frame({ width: 200, height: 100, root: Scene.Group({ children: [tree] }) })
    expect(Drawings.only(frame, new Set([fox])).root.opacity).toBe(0)
  })
})
