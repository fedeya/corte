# Beat

Make a film cut to the click track in `assets/click.wav`: 120 beats per minute, 16 beats, its first
beat at 0 seconds. `assets/hit.wav` is a short hit.

- The film is 16 beats long, four bars of four beats, and `click.wav` plays from its start.
- Each bar is one shot that fills the frame with a flat colour, cut on the bar's first beat: red
  `#FF0000`, then blue `#0000FF`, then green `#00FF00`, then yellow `#FFFF00`.
- On the second and the fourth beat of every bar, a white (`#FFFFFF`) square, 120 by 120 pixels,
  flashes at the center of the frame for 0.1 seconds, from the beat.
- `hit.wav` plays on the first beat of the green bar.

Nothing else is drawn: no text, no transitions. The only sounds are the click track and the hit.

Deliver `out/film.mp4`: 640×360 pixels, 30 frames per second, H.264 video and AAC audio.
