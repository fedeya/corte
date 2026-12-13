---
"corte-video": patch
---

Music and ambience now keep their levels when dialogue plays. To restore automatic ducking, import `Futz` from `corte-video/kit` and wrap the timeline with `timeline().pipe(Futz.underDialogue())`.

Use `Mix.insert("music", Mix.compress({ sidechain: "dialogue" }))` to lower just the music. A role, group or voice can trigger compression on a strip, with adjustable threshold, ratio, knee, attack and release.
