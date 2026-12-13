---
"corte-video": patch
---

Check what each video parent can hold when writing a view. Labels take text and spans, spans take text, and masks belong in groups or layers. Pass builders directly to named slots. Leave span and mask helpers' return types inferred instead of annotating them as `Video.Content`. Use `Video.GroupChild` to constrain a generic group helper.
