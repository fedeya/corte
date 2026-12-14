//! Test the actual lettering on a transparent surface, with the same font snapshot,
//! shaping, transforms and clipping as a frame. The caller has narrowed the search
//! to where the two labels could meet. Bound scratch space even for a 4K title.
use super::*;

impl Assets {
    pub fn ink_overlap(
        &self,
        first: &scene::Node,
        second: &scene::Node,
        [left, top, right, bottom]: [i32; 4],
    ) -> Result<Option<[i32; 4]>> {
        const TILE: i32 = 512;
        let width = (right - left).min(TILE);
        let height = (bottom - top).min(TILE);
        ensure!(
            width > 0 && height > 0 && left >= 0 && top >= 0,
            "empty ink region"
        );
        let mut surface = surfaces::raster_n32_premul((width, height)).context("no ink surface")?;
        let info = ImageInfo::new((width, height), ColorType::Alpha8, AlphaType::Premul, None);
        let mut a = vec![0u8; info.compute_min_byte_size()];
        let mut b = vec![0u8; a.len()];
        let mut bounds = [right, bottom, left, top];
        for y in (top..bottom).step_by(TILE as usize) {
            for x in (left..right).step_by(TILE as usize) {
                for (root, pixels) in [(first, &mut a), (second, &mut b)] {
                    let drawing = Drawing {
                        antialias: true,
                        root,
                        assets: self,
                        layers: &HashMap::new(),
                        layer_pixels: &RefCell::default(),
                        sksl_gpu_layers: &Cell::default(),
                        sksl_gpu_sources: &Cell::default(),
                        space: None,
                        space_gpu: &Cell::default(),
                        space_cpu: &Cell::default(),
                        space_inputs_gpu: &Cell::default(),
                        space_inputs_cpu: &Cell::default(),
                    };
                    let canvas = surface.canvas();
                    canvas.clear(Color::TRANSPARENT);
                    canvas.save();
                    canvas.translate((-(x as f32), -(y as f32)));
                    root.draw(canvas, &drawing, None, None, &RefCell::default())?;
                    canvas.restore();
                    ensure!(
                        surface.read_pixels(&info, pixels, info.min_row_bytes(), (0, 0)),
                        "cannot read ink"
                    );
                }
                for row in 0..height.min(bottom - y) {
                    let start = row as usize * info.min_row_bytes();
                    for col in 0..width.min(right - x) {
                        let i = start + col as usize;
                        if a[i] != 0 && b[i] != 0 {
                            bounds[0] = bounds[0].min(x + col);
                            bounds[1] = bounds[1].min(y + row);
                            bounds[2] = bounds[2].max(x + col + 1);
                            bounds[3] = bounds[3].max(y + row + 1);
                        }
                    }
                }
            }
        }
        Ok((bounds[0] < bounds[2]).then_some(bounds))
    }
}
