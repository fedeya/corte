import { name as spaceName } from "./space.ts"
import * as Renderer from "effect/ui/Renderer"
import { name } from "./vocabulary.ts"

interface Element {
  readonly _tag: "Element"
  readonly tag: string
  readonly attrs: Record<string, string>
  readonly props: Record<string, unknown>
  readonly children: Array<Node>
  parent: Element | undefined
}

interface Text {
  readonly _tag: "Text"
  text: string
  parent: Element | undefined
}

type Node = Element | Text

const createElement = (tag: string): Element => ({
  _tag: "Element",
  tag,
  attrs: {},
  props: {},
  children: [],
  parent: undefined,
})

const detach = (node: Node): void => {
  const parent = node.parent
  if (parent === undefined) return
  parent.children.splice(parent.children.indexOf(node), 1)
  node.parent = undefined
}

const owners = new WeakMap<Renderer.ServerNode, () => string | undefined>()

/** The instance that authored a node copied from the mounted tree. */
export const ownerOf = (node: Renderer.ServerNode): string | undefined => owners.get(node)?.()

/** The tree as the last commit left it, and how many commits came before. */
interface Commit {
  readonly revision: number
  readonly nodes: ReadonlyArray<Renderer.ServerNode>
}

export const make = () => {
  const container = createElement("container")
  let committed: Commit = { revision: 0, nodes: [] }
  let root: Renderer.Root<unknown, never, never> | undefined

  const snapshot = (node: Node): Renderer.ServerNode => {
    const copy: Renderer.ServerNode =
      node._tag === "Text"
        ? { _tag: "Text", text: node.text }
        : {
            _tag: "Element",
            tag: node.tag,
            attrs: { ...node.attrs },
            props: { ...node.props },
            children: node.children.map(snapshot),
          }
    // Instance lookup walks the mounted tree. Defer it until there is an error to attribute.
    owners.set(copy, () => (root === undefined ? undefined : Renderer.instanceAt(root, node)?.path))
    return copy
  }

  const host: Renderer.Host<Node> = {
    elements: [name, spaceName],
    controlled: new Set(),
    runsMounts: false,
    createElement,
    createText: (text) => ({ _tag: "Text", text, parent: undefined }),
    setText(node, text) {
      if (node._tag === "Text") node.text = text
    },
    setAttr(node, key, value) {
      if (node._tag !== "Element") return
      if (value === undefined) delete node.attrs[key]
      else Object.defineProperty(node.attrs, key, { value, enumerable: true, configurable: true })
    },
    setProp(node, key, value) {
      if (node._tag !== "Element") return
      if (value === undefined) delete node.props[key]
      else Object.defineProperty(node.props, key, { value, enumerable: true, configurable: true })
    },
    insertBefore(parent, node, ref) {
      if (parent._tag !== "Element") throw new Error("A video text node cannot be a container")
      if (ref === node) return
      detach(node)
      const index = ref === undefined ? parent.children.length : parent.children.indexOf(ref)
      if (index < 0) throw new Error("The reference node is not a child of the video container")
      parent.children.splice(index, 0, node)
      node.parent = parent
    },
    remove: detach,
    parentOf: (node) => node.parent,
    nextOf(node) {
      const siblings = node.parent?.children
      return siblings?.[siblings.indexOf(node) + 1]
    },
    setEvents() {},
    commit() {
      committed = { revision: committed.revision + 1, nodes: container.children.map(snapshot) }
    },
  }

  const trackOwners = (mounted: Renderer.Root<unknown, never, never>) => {
    root = mounted
  }

  return { container, host, trackOwners, committed: () => committed }
}
