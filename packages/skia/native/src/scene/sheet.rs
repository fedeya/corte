//! Record the group's resting box once. Skia maps it across the two triangles of
//! each cell, using the same top-right to bottom-left diagonal as Deform.sample.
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
    columns: usize,
    rows: usize,
    points: Vec<Destination>,
}

impl Sheet {
    pub fn draw(&self, canvas: &Canvas, draw: impl FnOnce(&Canvas) -> Result<()>) -> Result<()> {
        let (w, h) = (self.width, self.height);
        if w <= 0. || h <= 0. {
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
