---
"corte-video": patch
---

Layout, gradients and inspection now use the same curve and arc bounds as `Path.bounds`. Starting a new contour without drawing a segment leaves the existing drawing unchanged. A zero-length line can still paint a dot with a round cap.
