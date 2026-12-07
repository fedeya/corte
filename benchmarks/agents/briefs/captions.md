# Captions, dialogue stand-ins and a music bed

Make a 640×360, 30 fps video with no transitions. The three supplied takes are clean tones
in place of spoken dialogue. Discover their lengths from the WAV files.

| Order | Take | Full-frame background | Burned-in caption |
| --- | --- | --- | --- |
| First | `take-a.wav` | `#8A263B` | `ALPHA` |
| Second | `take-b.wav` | `#195E54` | `BRAVO` |
| Third | `take-c.wav` | `#3F3984` | `CHARLIE` |

Each card and its white, centered caption starts with the take and lasts as long. Use 44 px white
letters with the supplied Mono font, in the lower third, entirely inside x=40–600 and y=230–330.
Add half a second of dark `#151922` after the last take, with no caption or dialogue.

Run `bed.wav` from the start to the end, at approximately one quarter of its original linear
amplitude (−12 dB) whenever a take is playing and at full level for the final half-second.
Play takes at their supplied levels; leave enough headroom to avoid clipping. Keep all the
cards, captions and audio placement editable. Deliver `out/film.mp4` with H.264 and AAC.
