---
"corte-video": patch
---

Describe a character's voice in words and direct each line. `Speech.designed("an old pirate captain, deep and gravelly")` makes a voice from a description, and `Speech.model("qwen3-tts", { voice })` says it with Qwen3-TTS VoiceDesign, a new local model (`corte install speech qwen3-tts`, 2.2 GB, Apache-2.0, 10 languages). Chatterbox copies the same designed voice from a recording Qwen3-TTS makes of it once. A voice declared with `acts: ["direction"]` takes `direction: "whispering, terrified"` on each line; Qwen3-TTS and ElevenLabs' `eleven_v3` and `eleven_v4` read it, and the types refuse a cast that doesn't. `Speech.model` now refuses `speed` in the types for Chatterbox and Qwen3-TTS, which keep their own pace.
