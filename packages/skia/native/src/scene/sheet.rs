//! A plane uses a single projective transform. A flexible sheet uses the same
//! triangles as Deform.sample, with its ink sampled at their on-screen scale.
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use skia_safe::{
    BlendMode, Canvas, Color, FilterMode, Matrix, Paint, Point, Rect, TileMode,
    vertices::{Builder, BuilderFlags, VertexMode},
};

#[derive(Deserialize)]
pub struct Destination {
    across: f32,
    down: f32,
}

#[derive(Deserialize)]
pub struct Sheet {
    width: f32,
    height: f32,
    projection: Option<[f32; 8]>,
    #[serde(default)]
    columns: usize,
    #[serde(default)]
    rows: usize,
    #[serde(default)]
    points: Vec<Destination>,
}

const MAX_EDGE: i32 = 16384;
const MAX_PIXELS: i32 = 4096 * 4096;

// A single texture keeps adjacent triangles continuous. Crop it in rest space
// before limiting its size, so zooming into a small detail keeps its resolution.
struct Raster {
    size: (i32, i32),
    to_pixels: Matrix,
}

impl Raster {
    fn projected(rest: Rect, device: &Matrix, clip: Rect, limit: i32) -> Option<Self> {
        let mut visible = rest;
        if !visible.intersect(device.invert()?.map_rect(clip).0) {
            return None;
        }
        if !device.has_perspective() {
            return Some(Self::fit(rest, visible, device.max_scale(), limit));
        }
        // The derivative of (A p + t) / w is (A - projected(p) * grad(w)) / w.
        // Bound the numerator over the projected quad and the denominator over
        // its source. Both extrema can be bounded at the four corners.
        let (g, k) = (device.persp_x(), device.persp_y());
        let mut numerator = 0_f32;
        let mut denominator = f32::INFINITY;
        for p in visible.to_quad(None) {
            let q = device.map_point(p);
            let m = Matrix::new_all(
                device.scale_x() - q.x * g,
                device.skew_x() - q.x * k,
                0.,
                device.skew_y() - q.y * g,
                device.scale_y() - q.y * k,
                0.,
                0.,
                0.,
                1.,
            );
            numerator = numerator.max(m.max_scale());
            denominator = denominator.min(g * p.x + k * p.y + device[8]);
        }
        Some(Self::fit(rest, visible, numerator / denominator, limit))
    }

    fn fit(rest: Rect, visible: Rect, stretch: f32, limit: i32) -> Self {
        // Fit even disjoint visible pieces into a single 64 MiB N32 texture.
        // Rounding the full grid up, expanding the crop to whole texels and
        // including a neighbour for linear filtering cost at most five per axis.
        let margin = 5;
        let edge = limit.min(MAX_EDGE);
        let width = f64::from(visible.width());
        let height = f64::from(visible.height());
        let usable = f64::from(MAX_PIXELS - 2 * margin * edge);
        let scale = f64::from(stretch)
            .min(f64::from(edge - margin) / width.max(height))
            .min((usable / (width * height)).sqrt());
        // Keep the sampling grid fixed to the drawing as the clip moves.
        let axis = |length: f32, lo: f32, hi: f32| {
            let length = f64::from(length);
            // Avoid an extra texel for roundoff in an identity grid.
            let full = (length * scale * (1. - 1e-6)).ceil().max(1.);
            let density = full / length;
            let start = (f64::from(lo) * density - 1.).floor().max(0.);
            let end = (f64::from(hi) * density + 1.).ceil().min(full);
            ((end - start).max(1.) as i32, density as f32, -start as f32)
        };
        let (width, sx, x) = axis(rest.width(), visible.left, visible.right);
        let (height, sy, y) = axis(rest.height(), visible.top, visible.bottom);
        Self {
            size: (width, height),
            to_pixels: Matrix::scale_translate((sx, sy), (x, y)),
        }
    }
}

impl Sheet {
    fn triangles(&self, cells: std::ops::Range<usize>) -> impl Iterator<Item = [usize; 3]> {
        cells.flat_map(|i| {
            let a = i + i / self.columns;
            let c = a + self.columns + 1;
            // Start at the right angle so the last two vertices give the diagonal.
            [[a, c, a + 1], [c + 1, a + 1, c]]
        })
    }

    fn rest(&self, index: usize) -> Point {
        let stride = self.columns + 1;
        Point::new(
            self.width * (index % stride) as f32 / self.columns as f32,
            self.height * (index / stride) as f32 / self.rows as f32,
        )
    }

    fn position(&self, index: usize) -> Point {
        let p = &self.points[index];
        Point::new(p.across * self.width, p.down * self.height)
    }

    // Each triangle has its own affine map. Inverse-map the device clip before
    // taking the union, since the sheet may fold back over itself.
    fn grid_raster(&self, view: &Matrix, clip: Rect, limit: i32) -> Option<Raster> {
        let mut visible = Rect::new_empty();
        let mut stretch = 0_f32;
        for indices in self.triangles(0..self.columns * self.rows) {
            let src = indices.map(|i| self.rest(i));
            let dst = indices.map(|i| self.position(i));
            if !Rect::bounds_or_empty(&dst.map(|p| view.map_point(p))).intersects(clip) {
                continue;
            }
            let Some(local) = Matrix::from_poly_to_poly(&src, &dst) else {
                continue;
            };
            let device = Matrix::concat(view, &local);
            let Some(inverse) = device.invert() else {
                continue;
            };
            // The two triangles share a bounding box. Reject a clip wholly
            // across the diagonal before a hidden stretch can set the density.
            let corners = inverse.map_rect_to_quad(clip);
            let diagonal = src[2] - src[1];
            if corners.iter().all(|p| diagonal.cross(*p - src[1]) > 0.) {
                continue;
            }
            let mut region = Rect::bounds_or_empty(&src);
            if region.intersect(Rect::bounds_or_empty(&corners)) {
                visible.join(region);
                stretch = stretch.max(device.max_scale());
            }
        }
        (!visible.is_empty()).then(|| {
            Raster::fit(
                Rect::from_wh(self.width, self.height),
                visible,
                stretch,
                limit,
            )
        })
    }

    pub fn draw(
        &self,
        canvas: &Canvas,
        gpu_canvas: Option<&Canvas>,
        antialias: bool,
        draw: impl FnOnce(&Canvas) -> Result<()>,
    ) -> Result<()> {
        let (w, h) = (self.width, self.height);
        if w <= 0. || h <= 0. {
            return Ok(());
        }
        let Some(clip) = canvas.device_clip_bounds() else {
            return Ok(());
        };
        let clip = Rect::from_irect(clip);
        let view = canvas.local_to_device_as_3x3();
        let limit = gpu_canvas
            .and_then(Canvas::recording_context)
            .map_or(MAX_EDGE, |ctx| {
                ctx.max_render_target_size().min(ctx.max_texture_size())
            });
        // The homography works in fractions of the drawing's box.
        let projection = self.projection.map(|[a, b, c, d, e, f, g, k]| {
            Matrix::new_all(a, b * w / h, c * w, d * h / w, e, f * h, g / w, k / h, 1.)
        });
        let (cols, rows) = (self.columns, self.rows);
        let rect = Rect::from_wh(w, h);
        let raster = if let Some(pin) = &projection {
            Raster::projected(rect, &Matrix::concat(&view, pin), clip, limit)
        } else {
            ensure!(
                cols > 0
                    && rows > 0
                    && cols < (1 << 21)
                    && rows < (1 << 21)
                    && (cols + 1) * (rows + 1) == self.points.len()
                    && self.points.len() <= 1 << 21,
                "invalid drawing grid"
            );
            self.grid_raster(&view, clip, limit)
        };
        let Some(raster) = raster else { return Ok(()) };
        // A picture shader can choose its resolution before Skia sees the
        // per-triangle transforms. Render the children at the required density
        // here, so nested sheets also see their parent's sampling transform.
        let mut surface = crate::runtime_shader::surface(gpu_canvas, raster.size)
            .context("cannot allocate the visible drawing sheet")?;
        let target = surface.canvas();
        target.clear(Color::TRANSPARENT);
        target.concat(&raster.to_pixels);
        draw(target)?;
        let mut ink = Paint::default();
        let to_rest = raster
            .to_pixels
            .invert()
            .context("cannot invert the sheet's sampling transform")?;
        ink.set_shader(
            surface
                .image_snapshot()
                .to_shader(
                    (TileMode::Clamp, TileMode::Clamp),
                    FilterMode::Linear,
                    &to_rest,
                )
                .context("cannot sample the drawing sheet")?,
        );
        if let Some(pin) = projection {
            let saved = canvas.save();
            canvas.concat(&pin);
            ink.set_anti_alias(antialias);
            canvas.draw_rect(rect, &ink);
            canvas.restore_to_count(saved);
            return Ok(());
        }
        // No 16-bit index limit on large drawings. Stream bounded batches of triangles.
        let count = cols * rows;
        for first in (0..count).step_by(8192) {
            let end = count.min(first + 8192);
            let indices = || self.triangles(first..end).flatten();
            let mut mesh = Builder::new(
                VertexMode::Triangles,
                (end - first) * 6,
                0,
                BuilderFlags::HAS_TEX_COORDS,
            );
            for (out, index) in mesh.positions().iter_mut().zip(indices()) {
                *out = self.position(index);
            }
            for (out, index) in mesh
                .tex_coords()
                .context("missing sheet coordinates")?
                .iter_mut()
                .zip(indices())
            {
                *out = self.rest(index);
            }
            canvas.draw_vertices(&mesh.detach(), BlendMode::Modulate, &ink);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet(bottom_right: f32) -> Sheet {
        let corners = [(0., 0.), (1., 0.), (0., 1.), (bottom_right, bottom_right)];
        Sheet {
            width: 64.,
            height: 64.,
            columns: 1,
            rows: 1,
            projection: None,
            points: corners
                .map(|(across, down)| Destination { across, down })
                .into(),
        }
    }

    #[test]
    fn uses_the_most_stretched_direction_of_either_triangle() {
        // Only the lower triangle stretches, threefold along its diagonal.
        let view = Matrix::scale((2., 2.));
        let clip = Rect::from_wh(256., 256.);
        let raster = sheet(2.).grid_raster(&view, clip, MAX_EDGE).unwrap();
        assert_eq!(raster.size, (384, 384));
        // The clip only touches the upper triangle, whose mesh is at rest.
        let top = Rect::from_wh(16., 16.);
        let raster = sheet(2.).grid_raster(&view, top, MAX_EDGE).unwrap();
        assert_eq!(raster.size, (17, 17));
    }

    #[test]
    fn crops_before_limiting_a_close_up_and_keeps_the_grid_origin() {
        let view = Matrix::scale_translate((1024., 1024.), (-32768., -32768.));
        let clip = Rect::from_wh(128., 64.);
        let raster = sheet(1.).grid_raster(&view, clip, MAX_EDGE).unwrap();
        assert_eq!(raster.size, (130, 66));
        assert_eq!(raster.to_pixels.map_point((32., 32.)), Point::new(1., 1.));
        assert!(
            sheet(1.)
                .grid_raster(&view, clip.with_offset((65536., 0.)), MAX_EDGE)
                .is_none()
        );
    }

    #[test]
    fn bounds_large_surfaces_by_area_and_backend_dimensions() {
        for (w, h) in [(1., 1.), (16., 1.), (1., 128.), (16384., 1.)] {
            let bounds = Rect::from_wh(w, h);
            for limit in [2048, MAX_EDGE] {
                let (x, y) = Raster::fit(bounds, bounds, 1e8, limit).size;
                assert!((1..=limit).contains(&x) && (1..=limit).contains(&y));
                assert!(x * y <= MAX_PIXELS);
            }
        }
    }
}
