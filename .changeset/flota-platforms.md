---
"corte-video": patch
---

corte runs on Linux and Windows as well as macOS, on x64 and ARM64: its 3D renderer and its Skia rasterizer come built for macOS (Apple silicon and Intel), Linux with glibc 2.30 or later, and Windows, each in a package your package manager installs only where it runs. 3D draws with Metal on macOS, Vulkan on Linux, and Direct3D 12 or Vulkan on Windows. `corte doctor` gives install hints for each system.
