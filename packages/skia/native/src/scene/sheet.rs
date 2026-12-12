//! Record the group's resting box once. Use a single projective transform
//! for a plane, or the same triangles as Deform.sample for a flexible sheet.
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use skia_safe::{
    BlendMode, Canvas, FilterMode, Paint, PictureRecorder, Rect, TileMode,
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

impl Sheet {
    pub fn draw(&self, canvas: &Canvas, draw: impl FnOnce(&Canvas) -> Result<()>) -> Result<()> {
        let (w, h) = (self.width, self.height);
        if w <= 0. || h <= 0. {
            return Ok(());
        }
        let rect = Rect::from_wh(w, h);
        let mut recorder = PictureRecorder::new();
        draw(recorder.begin_recording(rect, false))?;
        let picture = recorder
            .finish_recording_as_picture(None)
            .context("cannot record the sheet")?;
        let mut ink = Paint::default();
        ink.set_shader(picture.to_shader(
            (TileMode::Clamp, TileMode::Clamp),
            FilterMode::Linear,
            None,
            &rect,
        ));
        if let Some([a, b, c, d, e, f, g, k]) = self.projection {
            // The homography works in fractions of the drawing's box.
            let matrix = skia_safe::Matrix::new_all(
                a,
                b * w / h,
                c * w,
                d * h / w,
                e,
                f * h,
                g / w,
                k / h,
                1.,
            );
            let saved = canvas.save();
            canvas.concat(&matrix);
            ink.set_anti_alias(true);
            canvas.draw_rect(rect, &ink);
            canvas.restore_to_count(saved);
            return Ok(());
        }
        let (cols, rows) = (self.columns, self.rows);
        ensure!(
            cols > 0
                && rows > 0
                && cols < (1 << 21)
                && rows < (1 << 21)
                && (cols + 1) * (rows + 1) == self.points.len()
                && self.points.len() <= 1 << 21,
            "invalid drawing grid"
        );
        // No 16-bit index limit on large drawings. Stream bounded batches of triangles.
        let count = cols * rows;
        for first in (0..count).step_by(8192) {
            let end = count.min(first + 8192);
            let indices = || {
                (first..end).flat_map(|i| {
                    let a = i + i / cols;
                    let c = a + cols + 1;
                    [a, c, a + 1, c + 1, a + 1, c]
                })
            };
            let mut mesh = Builder::new(
                VertexMode::Triangles,
                (end - first) * 6,
                0,
                BuilderFlags::HAS_TEX_COORDS,
            );
            for (out, index) in mesh.positions().iter_mut().zip(indices()) {
                let p = &self.points[index];
                *out = (p.across * w, p.down * h).into();
            }
            for (out, index) in mesh
                .tex_coords()
                .context("missing sheet coordinates")?
                .iter_mut()
                .zip(indices())
            {
                *out = (
                    w * (index % (cols + 1)) as f32 / cols as f32,
                    h * (index / (cols + 1)) as f32 / rows as f32,
                )
                    .into();
            }
            canvas.draw_vertices(&mesh.detach(), BlendMode::Modulate, &ink);
        }
        Ok(())
    }
}
