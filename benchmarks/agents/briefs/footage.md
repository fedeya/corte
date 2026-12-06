# Footage

Make a film around the screen recording in `assets/`: `demo.mp4`, 8 seconds of video with its own
sound.

1. It opens on a red shot of 1 second, with no sound.
2. It cuts to the recording, played from its second 2 to its second 6, with its own sound, in sync
   with its picture. The recording fills the frame.
3. As that stretch ends, it cuts to a blue shot of 1 second, with no sound, and the film ends.

The red and blue shots fill the frame with one flat colour: red `#FF0000`, blue `#0000FF`. Nothing
else is drawn: no text, no transitions. The only sound is the recording's, while it shows.

Deliver `out/film.mp4`: 640×360 pixels, 30 frames per second, H.264 video and AAC audio.
