---
"corte-video": patch
---

Speed up rendering by skipping unused 3D passes and converting opaque MP4 frames to BT.709 on the GPU. Builds with compatible FFmpeg headers and shared libraries can also encode H.264 pieces inside corte. Other installations keep using the FFmpeg command.
