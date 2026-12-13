---
"corte-video": patch
---

Keep speech providers separate from the film timeline. Importing `corte-video/ElevenLabs` now leaves the local voice models and Whisper unloaded. Existing imports and cached takes keep working.
