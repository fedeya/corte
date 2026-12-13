//! Stroke geometry carries the uncut distance and the side of the pen. A solid or
//! box paint fills its winding area once. A path paint uses those two coordinates.
use super::{Cap, Join, StrokeShape};
use anyhow::{Context, Result, ensure};
use lyon_tessellation::geometry_builder::StrokeVertexConstructor;
use lyon_tessellation::{
    BuffersBuilder, LineCap, LineJoin, StrokeOptions, StrokeTessellator, StrokeVertex,
    VertexBuffers, math::point, path,
};
use skia_safe::{
    BlendMode, Canvas, ContourMeasure, ContourMeasureIter, FilterMode, IRect, Paint, Path,
    PathBuilder, PathContourIter, PathVerb, Point, Rect, RoundOut, surfaces,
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
        // Skia does not antialias triangle edges. Supersample only for smooth
        // strokes. Both modes need an isolated surface for crossings.
        let scale = if paint.is_anti_alias() { 2 } else { 1 };
        let matrix = canvas.local_to_device_as_3x3();
        let (covered, _) = matrix.map_rect(vertices.bounds());
        let Some(clip) = canvas.device_clip_bounds() else {
            return Ok(());
        };
        let Some(bounds) = IRect::intersect(&covered.round_out(), &clip) else {
            return Ok(());
        };
        let mut surface =
            surfaces::raster_n32_premul((bounds.width() * scale, bounds.height() * scale))
                .context("cannot allocate the visible stroke")?;
        let target = surface.canvas();
        target.scale((scale as f32, scale as f32));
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
            if scale == 1 {
                FilterMode::Nearest
            } else {
                FilterMode::Linear
            },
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
        if len == 0. {
            // Match Path.trim: a dot appears as the advancing end reaches it.
            // A dot at the very start belongs to the first nonempty reveal.
            if self.range.as_ref().is_some_and(|r| {
                r.to <= r.from
                    || start > r.to * total
                    || (start <= r.from * total && !(start == 0. && r.from == 0.))
            }) {
                return Ok(Vec::new());
            }
        } else if hi <= lo {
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
        while at < hi || (len == 0. && at == 0.) {
            ensure!(index < 1_000_000, "too many dashes in stroke");
            let end = at + dash[index % count];
            if index % 2 == 0 && (end > lo || (end == lo && at == lo)) {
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

struct Pen<'a> {
    width: f32,
    start: f32,
    end: f32,
    end_width: f32,
    closed: bool,
    next: u32,
    incoming: Option<&'a mut Vec<(u32, Vertex)>>,
}

impl StrokeVertexConstructor<Vertex> for Pen<'_> {
    fn new_vertex(&mut self, mut v: StrokeVertex) -> Vertex {
        let id = self.next;
        self.next += 1;
        let attrs = v.interpolated_attributes();
        let (width, distance) = (attrs[0], attrs[1]);
        let axis = point(attrs[2], attrs[3]).to_vector();
        let y = if axis.square_length() > 0. {
            self.width * 0.5 * (1. + v.normal().dot(axis).clamp(-1., 1.))
        } else if v.side().is_positive() {
            self.width
        } else {
            0.
        };
        // Scale the normal after tessellation so zero-width tips stay finite and
        // the specified width is measured perpendicular to the centerline.
        let vertex = |width: f32, x: f32| {
            let p = v.position_on_path() + v.normal() * (width * 0.5);
            Vertex {
                at: Point::new(p.x, p.y),
                uv: Point::new(x, y),
            }
        };
        if distance == self.start {
            // Lyon emits separate vertices at the two ends of a closed path.
            // At an interior join the two edges can share vertices instead.
            if self.closed && v.advancement() > 0. {
                return vertex(self.end_width, self.end);
            }
            if let Some(incoming) = &mut self.incoming {
                incoming.push((id, vertex(self.end_width, self.end)));
            }
        }
        vertex(width, distance)
    }
}

// A wrapped dash has one geometric join, but two paint coordinates. Give
// incoming triangles their own copies of the seam vertices so the gradient
// finishes there. Draw the tail last, as on the original contour at a crossing.
fn split_wrap(
    mesh: &mut VertexBuffers<Vertex, u32>,
    first: usize,
    tail: f32,
    incoming: Vec<(u32, Vertex)>,
) {
    let mut last = Vec::new();
    let mut next = first;
    for i in (first..mesh.indices.len()).step_by(3) {
        let triangle = &mesh.indices[i..i + 3];
        if triangle
            .iter()
            .any(|&id| mesh.vertices[id as usize].uv.x >= tail)
        {
            last.extend_from_slice(triangle);
        } else {
            mesh.indices.copy_within(i..i + 3, next);
            next += 3;
        }
    }
    let base = mesh.vertices.len() as u32;
    for id in &mut last {
        if let Ok(index) = incoming.binary_search_by_key(id, |(old, _)| *old) {
            *id = base + index as u32;
        }
    }
    mesh.vertices.extend(incoming.into_iter().map(|(_, v)| v));
    mesh.indices[next..].copy_from_slice(&last);
}

enum Contour {
    Curve(ContourMeasure),
    Dot(Point),
}

impl Contour {
    fn length(&self) -> f32 {
        match self {
            Self::Curve(curve) => curve.length(),
            Self::Dot(_) => 0.,
        }
    }
}

// Skia measuring skips zero-length contours. Only split the path into its
// original contours when a cap could paint a missing segment. A move on its
// own contributes no ink, even when the pen has a round cap.
fn contours(path: &Path, shape: &StrokeShape) -> Vec<Contour> {
    let measured: Vec<_> = ContourMeasureIter::new(path, false, Some(16.))
        .map(Contour::Curve)
        .collect();
    if !matches!(shape.cap, Some(Cap::Round | Cap::Square))
        || path
            .verbs()
            .iter()
            .filter(|&&v| v == PathVerb::Move)
            .count()
            == measured.len()
    {
        return measured;
    }
    PathContourIter::new(path.points(), path.verbs(), path.conic_weights())
        .filter_map(|part| {
            let points = part.points();
            let first = *points.first()?;
            if points.len() < 2 {
                return None;
            }
            if points.iter().all(|&p| p == first) {
                return Some(Contour::Dot(first));
            }
            let subpath = Path::raw(points, part.verbs(), part.conics(), path.fill_type(), None);
            ContourMeasureIter::new(&subpath, false, Some(16.))
                .next()
                .map(Contour::Curve)
        })
        .collect()
}

pub(super) fn build(path: &Path, shape: &StrokeShape) -> Result<Ribbon> {
    let curves = contours(path, shape);
    let length = curves.iter().map(Contour::length).sum::<f32>();
    ensure!(
        length.is_finite() && shape.width.is_finite(),
        "stroke dimensions exceed the drawing range"
    );
    let mut mesh = VertexBuffers::new();
    if shape.width == 0. {
        return Ok(Ribbon { mesh, length });
    }

    let fraction = |distance: f32| if length > 0. { distance / length } else { 0. };
    let mut start = 0.;
    for contour in curves {
        let mut builder = path::Path::builder_with_attributes(4);
        let len = contour.length();
        let is_closed = matches!(&contour,Contour::Curve(curve) if curve.is_closed());
        let mut spans = shape.intervals(start, len, length)?;
        let closed = is_closed && spans.as_slice() == [(0., len)];
        // If both sides of the seam carry ink, the last dash continues into
        // the first. Give Lyon one subpath with an interior join at distance 0.
        let wrap = match spans.as_slice() {
            [(0., head), .., (tail, end)]
                if is_closed && *head > 0. && *tail < len && *end == len =>
            {
                Some(start + tail)
            }
            _ => None,
        };
        if wrap.is_some() {
            spans.rotate_right(1);
        }
        let mut steps = vec![0.];
        if let Contour::Curve(curve) = &contour {
            let mut a = 0.;
            for b in curve.verbs().map(|v| v.distance()).chain([len]) {
                if b > a {
                    flatten(curve, a, b, &mut steps, 0)?;
                    a = b;
                }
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
        for (index, (lo, hi)) in spans.into_iter().enumerate() {
            let begins = wrap.is_none() || index != 1;
            let ends = wrap.is_none() || index != 0;
            let first = steps.partition_point(|&d| d <= lo);
            let last = steps.partition_point(|&d| d < hi).max(first);
            for (i, d) in [lo]
                .into_iter()
                .chain(steps[first..last].iter().copied())
                .chain((ends && !closed).then_some(hi))
                .enumerate()
            {
                // An empty segment still makes Lyon emit the pen's cap.
                // Its paint stays at this distance, with y across the dot.
                let cap = !closed && ((begins && d == lo) || (ends && d == hi));
                let (p, normal) = match &contour {
                    Contour::Dot(p) => (*p, Point::new(0., 1.)),
                    Contour::Curve(curve) if cap => {
                        let (p, dir) = curve.pos_tan(d).context("missing tangent")?;
                        (p, Point::new(-dir.y, dir.x))
                    }
                    Contour::Curve(curve) => (position(curve, d)?, Point::default()),
                };
                let attrs = [
                    shape.width_at(fraction(start + d)),
                    start + d,
                    normal.x,
                    normal.y,
                ];
                if begins && i == 0 {
                    builder.begin(point(p.x, p.y), &attrs);
                } else {
                    builder.line_to(point(p.x, p.y), &attrs);
                }
            }
            if ends {
                builder.end(closed);
            }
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
        let first_index = mesh.indices.len();
        let mut incoming = Vec::new();
        let pen = Pen {
            width: shape.width,
            start,
            end: start + len,
            end_width: shape.width_at(fraction(start + len)),
            closed,
            next: mesh.vertices.len() as u32,
            incoming: wrap.map(|_| &mut incoming),
        };
        StrokeTessellator::new()
            .tessellate_path(
                &builder.build(),
                &options,
                &mut BuffersBuilder::new(&mut mesh, pen),
            )
            .map_err(|e| anyhow::anyhow!("cannot construct stroke: {e:?}"))?;
        if let Some(tail) = wrap {
            split_wrap(&mut mesh, first_index, tail, incoming);
        }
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
