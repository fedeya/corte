//! Text as a solid: a font's outlines for each character, filled front and back by lyon, and
//! walled round along their flattened contours.

use lyon_tessellation::geom::point;
use lyon_tessellation::path::iterator::PathIterator;
use lyon_tessellation::path::Path;
use lyon_tessellation::{BuffersBuilder, FillOptions, FillRule, FillTessellator, FillVertex, VertexBuffers};

pub struct Built {
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub uvs: Vec<f32>,
    pub triangles: Vec<u32>,
}

/// Collects a glyph's outline into a lyon path, scaled to ems and moved along the line.
struct Outline {
    builder: lyon_tessellation::path::path::Builder,
    scale: f32,
    x: f32,
    open: bool,
}

impl Outline {
    fn at(&self, x: f32, y: f32) -> lyon_tessellation::math::Point {
        point(self.x + x * self.scale, y * self.scale)
    }
}

impl ttf_parser::OutlineBuilder for Outline {
    fn move_to(&mut self, x: f32, y: f32) {
        if self.open {
            self.builder.end(true);
        }
        let at = self.at(x, y);
        self.builder.begin(at);
        self.open = true;
    }

    fn line_to(&mut self, x: f32, y: f32) {
        let at = self.at(x, y);
        self.builder.line_to(at);
    }

    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let (control, to) = (self.at(x1, y1), self.at(x, y));
        self.builder.quadratic_bezier_to(control, to);
    }

    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let (first, second, to) = (self.at(x1, y1), self.at(x2, y2), self.at(x, y));
        self.builder.cubic_bezier_to(first, second, to);
    }

    fn close(&mut self) {
        if self.open {
            self.builder.end(true);
            self.open = false;
        }
    }
}

fn signed_area(contour: &[[f32; 2]]) -> f32 {
    let mut sum = 0.0;
    for (index, a) in contour.iter().enumerate() {
        let b = contour[(index + 1) % contour.len()];
        sum += a[0] * b[1] - b[0] * a[1];
    }
    sum / 2.0
}

pub fn mesh(font: &[u8], text: &str, depth: f32, tolerance: f32, spacing: f32) -> Result<Built, String> {
    let face = ttf_parser::Face::parse(font, 0).map_err(|error| format!("The font can't be read: {error}"))?;
    let scale = 1.0 / f32::from(face.units_per_em());
    let mut x = 0.0;
    // Each glyph's path, and which side of its contours is filled.
    let mut glyphs: Vec<(Path, Vec<Vec<[f32; 2]>>)> = Vec::new();
    for character in text.chars() {
        let Some(glyph) = face.glyph_index(character) else {
            return Err(format!("The font has no glyph for {character:?}"));
        };
        let mut outline = Outline { builder: Path::builder(), scale, x, open: false };
        let drawn = face.outline_glyph(glyph, &mut outline).is_some();
        if outline.open {
            outline.builder.end(true);
        }
        let path = outline.builder.build();
        if drawn {
            let mut contours: Vec<Vec<[f32; 2]>> = Vec::new();
            for event in path.iter().flattened(tolerance) {
                match event {
                    lyon_tessellation::path::Event::Begin { at } => contours.push(vec![[at.x, at.y]]),
                    lyon_tessellation::path::Event::Line { to, .. } => {
                        if let Some(contour) = contours.last_mut() {
                            contour.push([to.x, to.y]);
                        }
                    }
                    lyon_tessellation::path::Event::End { .. } => {}
                    _ => {}
                }
            }
            glyphs.push((path, contours));
        }
        x += f32::from(face.glyph_hor_advance(glyph).unwrap_or(0)) * scale + spacing;
    }
    let width = (x - spacing).max(0.0);
    let shift = -width / 2.0;
    let (mut low, mut high) = ([f32::MAX; 2], [f32::MIN; 2]);
    for (_, contours) in &glyphs {
        for point in contours.iter().flatten() {
            low = [low[0].min(point[0]), low[1].min(point[1])];
            high = [high[0].max(point[0]), high[1].max(point[1])];
        }
    }
    let span = [(high[0] - low[0]).max(1e-6), (high[1] - low[1]).max(1e-6)];
    let mut built = Built { positions: Vec::new(), normals: Vec::new(), uvs: Vec::new(), triangles: Vec::new() };
    let half = depth / 2.0;
    let vertex = |built: &mut Built, p: [f32; 3], n: [f32; 3], uv: [f32; 2]| -> u32 {
        built.positions.extend_from_slice(&[p[0] + shift, p[1], p[2]]);
        built.normals.extend_from_slice(&n);
        built.uvs.extend_from_slice(&uv);
        (built.positions.len() / 3 - 1) as u32
    };
    let cap_uv = |p: [f32; 2]| [(p[0] - low[0]) / span[0], (high[1] - p[1]) / span[1]];
    let mut tessellator = FillTessellator::new();
    for (path, contours) in &glyphs {
        // Front and back: the outline filled, each triangle turned to face its way.
        let mut fill: VertexBuffers<[f32; 2], u32> = VertexBuffers::new();
        tessellator
            .tessellate_path(
                path,
                &FillOptions::tolerance(tolerance).with_fill_rule(FillRule::NonZero),
                &mut BuffersBuilder::new(&mut fill, |vertex: FillVertex| vertex.position().to_array()),
            )
            .map_err(|error| format!("The outline can't be filled: {error:?}"))?;
        for (z, facing) in [(half, 1.0f32), (-half, -1.0f32)] {
            let base: Vec<u32> = fill.vertices.iter().map(|p| vertex(&mut built, [p[0], p[1], z], [0.0, 0.0, facing], cap_uv(*p))).collect();
            for triangle in fill.indices.chunks_exact(3) {
                let [a, b, c] = [triangle[0] as usize, triangle[1] as usize, triangle[2] as usize];
                let (pa, pb, pc) = (fill.vertices[a], fill.vertices[b], fill.vertices[c]);
                let area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
                if (area > 0.0) == (facing > 0.0) {
                    built.triangles.extend_from_slice(&[base[a], base[b], base[c]]);
                } else {
                    built.triangles.extend_from_slice(&[base[a], base[c], base[b]]);
                }
            }
        }
        // The walls: a quad along each edge of each contour, facing away from the filled side,
        // which the glyph's largest contour says: it's an outer one.
        let largest = contours.iter().map(|contour| signed_area(contour)).fold(0.0f32, |most, area| if area.abs() > most.abs() { area } else { most });
        let outward_left = largest < 0.0;
        for contour in contours {
            let count = contour.len();
            if count < 2 {
                continue;
            }
            let mut along = 0.0;
            for index in 0..count {
                let (a, b) = (contour[index], contour[(index + 1) % count]);
                let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
                let length = (dx * dx + dy * dy).sqrt();
                if length < 1e-7 {
                    continue;
                }
                let normal = if outward_left { [-dy / length, dx / length, 0.0] } else { [dy / length, -dx / length, 0.0] };
                let i0 = vertex(&mut built, [a[0], a[1], half], normal, [along, 0.0]);
                let i1 = vertex(&mut built, [b[0], b[1], half], normal, [along + length, 0.0]);
                let i2 = vertex(&mut built, [b[0], b[1], -half], normal, [along + length, 1.0]);
                let i3 = vertex(&mut built, [a[0], a[1], -half], normal, [along, 1.0]);
                along += length;
                // Counterclockwise seen from outside.
                let e1 = [b[0] - a[0], b[1] - a[1], 0.0];
                let e2 = [b[0] - a[0], b[1] - a[1], -depth];
                let c = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
                if c[0] * normal[0] + c[1] * normal[1] + c[2] * normal[2] >= 0.0 {
                    built.triangles.extend_from_slice(&[i0, i1, i2, i0, i2, i3]);
                } else {
                    built.triangles.extend_from_slice(&[i0, i2, i1, i0, i3, i2]);
                }
            }
        }
    }
    if built.triangles.is_empty() {
        return Err(format!("{text:?} draws nothing in this font"));
    }
    Ok(built)
}
