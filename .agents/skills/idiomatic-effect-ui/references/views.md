# Views and builders

Source: `src/ui/View.ts` (ElementBuilder, ContainerBuilder, Shorthand, Helper),
`src/ui/html/Html.ts`, `ai-docs/src/90_ui/01_basics/` (the guide, `60_view-functions.ts`),
`07_browser/30_canvas.ts`, `40_svg.ts`, `50_custom-elements.ts`, `12_hosts/10_sharing-logic.ts`.

## A builder is a value

`h.div`, `h.button` and the rest are builders. Every chain method copies the builder and returns
the copy, keeping its class, so:

- Methods that set different things chain **in any order**:
  `h.button.attr("type", "submit").disabled(x).on("click", m)` and any permutation build the same
  element. Two that set the same thing are last-call-wins: a second `.style(...)`, `.on` for the
  same event, `.modal`, `.popover`, or `.attr("class", …)` (which replaces, where `.class` appends).
- A builder can be stored, passed and returned, and the receiver can chain on. Nothing is mutated.
- A builder is content as it is: a view, a child and a fallback take it without building it. Call
  `View.build(builder, children)` only where a finished `View.Element` is required.
- `.children(...)` adds after the children it already holds and returns the builder, so a second
  call appends. A container on `h` is also callable: `h.h2(title)` is `h.h2.children(title)`.
- Children are nodes, builders, strings, arrays (flattened, keeping each child's requirements) and
  holes: `false`, `null` and `undefined` render nothing, so `cond && h.p(...)` is the idiom.
- Calling a choice of roots, `(cond ? h.h2 : h.h1)(title)`, doesn't compile; write
  `(cond ? h.h2 : h.h1).children(title)`.

## The HTML builder's methods

| Method | Behaviour |
|---|---|
| `.key(k)` | Keeps the node when siblings move; unique among siblings |
| `.attr(name, value)` / `.attrs({...})` | Sets attributes; `undefined` removes one. Values are strings |
| `.class(...tokens)` | Appends tokens, skipping `false`, `null`, `undefined`, `""`; `cond && "name"` |
| `.style({...})` | The inline `style` attribute, camelCase names, falsy values skipped; a second call replaces it (OpenTUI's `.style` merges instead) |
| `.on(event, handler, options?)` | A message, or a function from a plain payload (`{ value }`, `{ key, ctrl }`) to a message or `undefined`. It never sees the DOM event |
| `.value(x)`, `.disabled(b)`, `.modal(open)`, `.popover(mode, open)` | Typed properties; `value` is controlled |
| `.ref(Html.ref(...))` | Names the element for ref Commands (`HtmlCommand.focus`) |
| `.onMount(mount)` | Starts a mount with the element's host node |
| `.forward(place)` | Lets the caller's chain and children land on an inner element |

With `{ preventDefault: true }`, the default is cancelled only when the handler returns a
message, so `({ ctrl, meta, key }) => (ctrl || meta) && key === "s" ? RequestedSave() : undefined`
cancels Ctrl+S and lets every other key type. A form's `submit` is always cancelled when the
form has a handler or uses the `dialog` method; otherwise the browser default stays.

## View functions

A stateless wrapper is a plain function, named in CapitalCase like a component, taking `h` first:

```ts
const Card = <M>(h: Html.H<M>) => h.section.class("card")

const Field = <M, C extends View.Children<M>>(h: Html.H<M>, options: {
  readonly label: string
  readonly children: C
}) => h.label.children(options.label, h.div.class("control").children(options.children))
```

- **When the root is the hole, return its builder** and let the caller add children:
  `Card(h).children(...)`. No children generic is needed, and the function can add children of its
  own and still return the builder.
- For a nested hole, take an options object whose children stay inferred through
  `C extends View.Children<M>`. `View.Children<M>` is a generic constraint, never a parameter
  annotation: annotating erases the children's requirements. Pass `children: [a, b]` and don't
  spread it. `View.Input<M>` instead rejects children that need services.
- Or keep the nested hole a builder with `forward`:

  ```ts
  const Framed = <M>(h: Html.H<M>) =>
    h.div.class("control").forward((control) => h.div.class("frame").children(control))

  Framed(h).class("wide").children(h.input)   // lands on the control, inside the frame
  ```

- An application types `h` as `Html.H<M>` (or `OpenTui.H<M>`). A library's view function types
  `h` by what it needs instead (`{ readonly input: ... }`), so it works with any vocabulary that
  has it.
- A view function can't be loaded lazily or hold state; when it needs either, make it a component.

## Helpers on `h`

- `h.props`, `h.queries`, `h.reads`, `h.slots`: what the instance has, read in the view.
- `h.isRunning(Command)`: true while this instance has a run queued or running. View only; what
  `update` decides on belongs in the Model.
- `h.id(name, key?)`: an id derived from the instance's path, equal on server and client, for
  `aria-describedby` and the like.
- `h.lazy(fn, ...args)`: the node `fn` builds, built again only when an argument changes (`===`).
  Declare `fn` outside the view, make it depend only on its arguments, and give each call its own
  first argument, such as the row it shows.
- `h.children.<name>(...)`: places a child bound in the definition's `children`; see composition.
- `h.el(tag)` and `h.text(text)`: any host element by name with untyped payloads, and a text node,
  for host-neutral code.

## Custom elements and SVG

- A web component from another library is bound once, at module level, like a Command:
  `Html.customElement({ tag, properties: { color: Schema.String }, events: { "color-changed":
  Schema.Struct({ value: Schema.String }) } })`. Each property gets a typed method (`.color(x)`),
  each event a decoded payload. A property named like a builder method (`content`, `id`, `class`,
  `style`, `key`, `ref`) gets no method and is set with `.prop(name, value)`.
- SVG tags are on `h` like HTML ones (`h.svg`, `h.path`, `h.circle`, `h.g`), with attributes as
  strings checked per tag; SVG `<text>` is `h.svgText`, since `h.text` makes a text node.
- `Canvas.view(h, { width, height, shapes, … })` draws a scene of plain shapes built from the Model
  and repaints only when the scene differs.
