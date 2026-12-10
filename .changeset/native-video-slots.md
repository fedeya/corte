---
"corte-video": patch
---

Declare native Effect UI slots on `Video.view` and place them with `h.slots`. The caller can fill each named slot with drawings or child components that read the caller's shared values.

**Breaking change**

Read a `Video.view`'s decoded props from `h.props`. Migrate `view: (h, { title }) => h.label.children(title)` to `view: (h) => h.label.children(h.props.title)`.
