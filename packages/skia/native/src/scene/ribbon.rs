//! Stroke geometry carries the uncut distance and the side of the pen. A solid or
//! box paint fills its winding area once. A path paint uses those two coordinates.
use super::{Cap, Join, StrokeShape};
use anyhow::{Context, Result, ensure};
use lyon_tessellation::{
    BuffersBuilder, LineCap, LineJoin, StrokeOptions, StrokeTessellator, StrokeVertex,
    VertexBuffers, math::point, path,
};
use skia_safe::{
    BlendMode, Canvas, ContourMeasure, ContourMeasureIter, FilterMode, IRect, Paint, Path,
    PathBuilder, Point, Rect, RoundOut, surfaces,
    vertices::{Builder, BuilderFlags, VertexMode},
};

#[derive(Clone, Copy)]
struct Vertex {
    at: Point,
    uv: Point,
}

pub(super) struct Ribbon {
    pub length: f32,
    mesh: VertexBuffers<Vertex, u32>,
}

impl Ribbon {
    // Wind every face the same way, including at folds. Opposite edges
    // cancel exactly by vertex index. Giving Skia only the remaining loops
    // avoids rasterizing a pen full of shared, antialiased interior edges.
    pub fn area(&self) -> Path {
        let mut edges = vec![Vec::new(); self.mesh.vertices.len()];
        let point = |i: usize| self.mesh.vertices[i].at;
        for tri in self.mesh.indices.chunks_exact(3) {
            let [a, mut b, mut c] = [tri[0] as usize, tri[1] as usize, tri[2] as usize];
            let u = point(b) - point(a);
            let v = point(c) - point(a);
            let cross = u.x * v.y - u.y * v.x;
            if cross == 0. {
                continue;
            }
            if cross < 0. {
                std::mem::swap(&mut b, &mut c);
            }
            for (from, to) in [(a, b), (b, c), (c, a)] {
                if let Some(i) = edges[to].iter().position(|&other| other == from) {
                    edges[to].swap_remove(i);
                } else {
                    edges[from].push(to);
                }
            }
        }
        let mut result = PathBuilder::new();
        for first in 0..edges.len() {
            while !edges[first].is_empty() {
                result.move_to(point(first));
                let mut from = first;
                while let Some(to) = edges[from].pop() {
                    if to == first {
                        break;
                    }
                    result.line_to(point(to));
                    from = to;
                }
                result.close();
            }
        }
        result.detach()
    }

    pub fn draw(&self, canvas: &Canvas, mut paint: Paint, along: bool) -> Result<()> {
        if self.mesh.indices.is_empty() {
            return Ok(());
        }
        if !along || paint.shader().is_none() {
            canvas.draw_path(&self.area(), &paint);
            return Ok(());
        }
        let n = self.mesh.indices.len();
        let mut builder = Builder::new(VertexMode::Triangles, n, 0, BuilderFlags::HAS_TEX_COORDS);
        for (out, &idx) in builder.positions().iter_mut().zip(&self.mesh.indices) {
            *out = self.mesh.vertices[idx as usize].at;
        }
        for (out, &idx) in builder
            .tex_coords()
            .context("missing stroke coordinates")?
            .iter_mut()
            .zip(&self.mesh.indices)
        {
            *out = self.mesh.vertices[idx as usize].uv;
        }
        // The later visit to a crossing supplies its color. Apply alpha just once
        // when compositing the completed stroke over the picture.
        let vertices = builder.detach();
        // Skia does not antialias triangle edges. Rasterize just the visible
        // pixels at twice the device resolution, then average each four samples.
        let matrix = canvas.local_to_device_as_3x3();
        let (covered, _) = matrix.map_rect(vertices.bounds());
        let Some(clip) = canvas.device_clip_bounds() else {
            return Ok(());
        };
        let Some(bounds) = IRect::intersect(&covered.round_out(), &clip) else {
            return Ok(());
        };
        let mut surface = surfaces::raster_n32_premul((bounds.width() * 2, bounds.height() * 2))
            .context("cannot allocate the visible stroke")?;
        let target = surface.canvas();
        target.scale((2., 2.));
        target.translate((-(bounds.left as f32), -(bounds.top as f32)));
        target.concat(&matrix);
        paint.set_blend_mode(BlendMode::Src);
        target.draw_vertices(&vertices, BlendMode::Modulate, &paint);
        let saved = canvas.save();
        canvas.reset_matrix();
        canvas.draw_image_rect_with_sampling_options(
            surface.image_snapshot(),
            None,
            Rect::from_irect(bounds),
            FilterMode::Linear,
            &Paint::default(),
        );
        canvas.restore_to_count(saved);
        Ok(())
    }
}

impl StrokeShape {
    fn width_at(&self, u: f32) -> f32 {
        let Some(points) = self.profile.as_deref() else {
            return self.width;
        };
        let i = points.partition_point(|p| p[0] <= u);
        if i == 0 {
            return points[0][1];
        }
        let [x, a] = points[i - 1];
        let Some(&[y, b]) = points.get(i) else {
            return a;
        };
        a + (b - a) * ((u - x) / (y - x))
    }
    fn intervals(&self, start: f32, len: f32, total: f32) -> Result<Vec<(f32, f32)>> {
        let (lo, hi) = self.range.as_ref().map_or((0., len), |r| {
            (
                (r.from * total - start).max(0.),
                (r.to * total - start).min(len),
            )
        });
        if hi <= lo {
            return Ok(Vec::new());
        }
        let Some(dash) = &self.dash else {
            return Ok(vec![(lo, hi)]);
        };
        let count = dash.len();
        let cycle = dash.iter().sum::<f32>() * if count % 2 == 0 { 1. } else { 2. };
        ensure!(
            cycle > 0. && cycle.is_finite(),
            "a dash pattern must have positive length"
        );
        let mut at = lo - (lo + self.dash_offset.unwrap_or(0.)).rem_euclid(cycle);
        let mut spans = Vec::new();
        let mut index = 0;
        while at < hi {
            ensure!(index < 1_000_000, "too many dashes in stroke");
            let end = at + dash[index % count];
            if index % 2 == 0 && end >= lo {
                spans.push((at.max(lo), end.min(hi)));
            }
            at = end;
            index += 1;
        }
        Ok(spans)
    }
}

fn position(curve: &ContourMeasure, d: f32) -> Result<Point> {
    Ok(curve.pos_tan(d).context("unmeasurable stroke")?.0)
}

// Keep every corner and profile stop. Subdivide curves until a chord is within
// a small fraction of a drawing unit of the curve at its quarter points.
fn flatten(curve: &ContourMeasure, a: f32, b: f32, steps: &mut Vec<f32>, depth: u32) -> Result<()> {
    ensure!(steps.len() < 1_000_000, "stroke needs too many sections");
    if depth < 20 && b - a > 0.1 {
        let p = position(curve, a)?;
        let q = position(curve, b)?;
        for f in [0.5, 0.25, 0.75] {
            let actual = position(curve, a + (b - a) * f)?;
            if (actual - (p + (q - p) * f)).length() > 0.05 {
                let mid = a + (b - a) * 0.5;
                flatten(curve, a, mid, steps, depth + 1)?;
                return flatten(curve, mid, b, steps, depth + 1);
            }
        }
    }
    steps.push(b);
    Ok(())
}

pub(super) fn build(path: &Path, shape: &StrokeShape) -> Result<Ribbon> {
    let curves: Vec<_> = ContourMeasureIter::new(path, false, Some(16.)).collect();
    let length = curves.iter().map(|c| c.length()).sum::<f32>();
    ensure!(
        length.is_finite() && shape.width.is_finite(),
        "stroke dimensions exceed the drawing range"
    );
    let mut mesh = VertexBuffers::new();
    if length == 0. || shape.width == 0. {
        return Ok(Ribbon { mesh, length });
    }

    let mut start = 0.;
    for curve in curves {
        // Keep a closed contour's two visits to the seam distinct. Lyon emits
        // both with the first point's attributes, but different advancements.
        let mut builder = path::Path::builder_with_attributes(4);
        let len = curve.length();
        let mut seam = false;
        let mut steps = vec![0.];
        let mut a = 0.;
        for b in curve.verbs().map(|v| v.distance()).chain([len]) {
            if b > a {
                flatten(&curve, a, b, &mut steps, 0)?;
                a = b;
            }
        }
        if let Some(knots) = &shape.profile {
            steps.extend(
                knots
                    .iter()
                    .map(|p| p[0] * length - start)
                    .filter(|&d| d > 0. && d < len),
            );
            // On a taper a pair of affine triangles approximates a trapezoid.
            // Bound the change of width per section so the motif does not shear
            // across a long straight segment. Preserve both sides of a jump.
            for pair in knots.windows(2) {
                let [[u, w], [v, z]] = [pair[0], pair[1]];
                let from = u * length - start;
                let to = v * length - start;
                if to <= 0. || from >= len {
                    continue;
                }
                if u == v {
                    if to > 0.05 {
                        steps.push(to - 0.05);
                    }
                    continue;
                }
                let n = (w - z).abs().ceil().min(((to - from) / 0.05).ceil()) as usize;
                ensure!(
                    n <= 1_000_000 - steps.len().min(1_000_000),
                    "stroke needs too many sections"
                );
                steps.extend(
                    (1..n)
                        .map(|j| from + (to - from) * (j as f32 / n as f32))
                        .filter(|&d| d > 0. && d < len),
                );
            }
            steps.sort_by(f32::total_cmp);
            steps.dedup();
        }
        for (lo, hi) in shape.intervals(start, len, length)? {
            let closed = curve.is_closed() && lo == 0. && hi == len;
            seam = closed;
            let first = steps.partition_point(|&d| d <= lo);
            let last = steps.partition_point(|&d| d < hi).max(first);
            for (i, d) in [lo]
                .into_iter()
                .chain(steps[first..last].iter().copied())
                .chain((!closed).then_some(hi))
                .enumerate()
            {
                let p = position(&curve, d)?;
                // Round caps need the projection on the pen's axis, including
                // intermediate vertices between its left and right edges.
                let normal = if !closed && (d == lo || d == hi) {
                    let dir = curve.pos_tan(d).context("missing tangent")?.1;
                    Point::new(-dir.y, dir.x)
                } else {
                    Point::default()
                };
                let attrs = [
                    shape.width_at((start + d) / length),
                    start + d,
                    normal.x,
                    normal.y,
                ];
                if i == 0 {
                    builder.begin(point(p.x, p.y), &attrs);
                } else {
                    builder.line_to(point(p.x, p.y), &attrs);
                }
            }
            builder.end(closed);
        }
        let options = StrokeOptions::tolerance(0.05)
            .with_line_width(shape.width)
            .with_line_cap(match shape.cap {
                Some(Cap::Round) => LineCap::Round,
                Some(Cap::Square) => LineCap::Square,
                _ => LineCap::Butt,
            })
            .with_line_join(match shape.join {
                Some(Join::Round) => LineJoin::Round,
                Some(Join::Bevel) => LineJoin::Bevel,
                _ => LineJoin::Miter,
            })
            .with_miter_limit(shape.miter_limit.unwrap_or(4.));
        StrokeTessellator::new()
            .tessellate_path(
                &builder.build(),
                &options,
                &mut BuffersBuilder::new(&mut mesh, |mut v: StrokeVertex| {
                    // Scale the normal after tessellation so zero-width tips stay finite and
                    // the specified width is measured perpendicular to the centerline.
                    let at_end =
                        seam && v.interpolated_attributes()[1] == start && v.advancement() > 0.;
                    let width = if at_end {
                        shape.width_at((start + len) / length)
                    } else {
                        v.interpolated_attributes()[0]
                    };
                    let p = v.position_on_path() + v.normal() * (width * 0.5);
                    let attrs = v.interpolated_attributes();
                    let axis = point(attrs[2], attrs[3]).to_vector();
                    let y = if axis.square_length() > 0. {
                        shape.width * 0.5 * (1. + v.normal().dot(axis).clamp(-1., 1.))
                    } else if v.side().is_positive() {
                        shape.width
                    } else {
                        0.
                    };
                    let x = if at_end {
                        start + len
                    } else {
                        v.interpolated_attributes()[1]
                    };
                    Vertex {
                        at: Point::new(p.x, p.y),
                        uv: Point::new(x, y),
                    }
                }),
            )
            .map_err(|e| anyhow::anyhow!("cannot construct stroke: {e:?}"))?;
        start += len;
    }
    ensure!(
        mesh.vertices
            .iter()
            .all(|v| v.at.x.is_finite() && v.at.y.is_finite()),
        "stroke produced a non-finite outline"
    );
    Ok(Ribbon { length, mesh })
}
