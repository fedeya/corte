---
"corte-video": patch
---

Keep Effect logs off JSON stdout and report invalid arguments as JSON. Check the local render record in `corte rhythm` so a failed render, a replaced movie or a different edit cannot silently pass as the requested selection. Report nested warnings at the first placement that plays the affected instant, keeping trimmed warnings local to the nest.
