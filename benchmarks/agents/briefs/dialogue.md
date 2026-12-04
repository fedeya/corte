# Dialogue

Make a film from the three recorded lines in `assets/`: `a.wav`, `b.wav` and `c.wav`.

1. It opens on a red shot. `a.wav` starts 0.5 seconds in.
2. Half a second after `a.wav` ends, it cuts to a blue shot, and `b.wav` starts at that cut.
3. 0.2 seconds after `b.wav` ends, a white square, 120 by 120 pixels, appears at the center of the
   frame for 0.4 seconds.
4. As the square disappears, it cuts to a green shot. `c.wav` starts 0.2 seconds after that cut.
5. The film ends 1 second after `c.wav` ends.

Each shot fills the frame with one flat colour: red `#FF0000`, blue `#0000FF`, green `#00FF00`, and the
square is white `#FFFFFF`. Nothing else is drawn: no text, no transitions. The only sounds are the
three lines.

Deliver `out/film.mp4`: 640×360 pixels, 30 frames per second, H.264 video and AAC audio.
