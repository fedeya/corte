---
"corte-video": patch
---

Give a `Space` world's fog a `scatter` and the light of its lamps and the sun shows in the fog it crosses: a lighthouse's beam, headlights in rain, sunbeams between trees, with the lamp in the frame or out of it. What a spot's or the sun's shadow blocks shadows the fog behind it, and what stands in front hides the beam behind it. `scatter: { strength, forward }` sets how bright the light shows and how much more it goes on ahead, and a lamp's or the light's `scatter` sets its share, 0 to keep it out of the air. `corte frame` lists each light the fog shows under `fog`, and `Space.Fog` names the whole fog. A world without `scatter` draws as it did.
