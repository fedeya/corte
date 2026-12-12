//! Filled regions retain double-precision Béziers across operations. Only the codec and
//! the drawing boundary use SVG. iCurve resolves intersections on a shared integer grid.

use anyhow::{Result, bail, ensure};
use i_curve::{
    FillRule, FloatCurveOverlay, FloatCurvePath, FloatCurveSegment as Segment, OverlayRule,
};
use kurbo::{
    Arc, BezPath, Join, ParamCurve, ParamCurveNearest, PathEl, PathSeg, Point, Shape,
    TranslateScale, offset::offset_cubic,
};
use napi::bindgen_prelude::{Float64Array, Uint8Array};
use napi_derive::napi;
use svgtypes::{SimplePathSegment, SimplifyingPathParser};

use crate::failure;

type Contour = FloatCurvePath<[f64; 2]>;
type Overlay = FloatCurveOverlay<[f64; 2], i64>;

#[napi]
pub struct PathRegion {
    path: BezPath,
}

#[napi]
impl PathRegion {
    #[napi(constructor, catch_unwind)]
    pub fn new(d: String, even_odd: bool) -> napi::Result<Self> {
        let rule = if even_odd {
            FillRule::EvenOdd
        } else {
            FillRule::NonZero
        };
        parse(&d)
            .and_then(|path| resolve(&path, rule))
            .map_err(failure)
    }

    // Test a batch against the resolved curves, including holes, without an SVG round trip.
    #[napi]
    pub fn membership(&self, points: Float64Array) -> Uint8Array {
        // Winding alone assigns shared edges to just one side. Keep the outline of
        // a hole in the ink too, as when sampling a grid aligned with a glyph.
        let edges: Vec<_> = self
            .path
            .segments()
            .map(|seg| {
                let bounds = match seg {
                    PathSeg::Line(line) => line.bounding_box(),
                    PathSeg::Quad(quad) => quad.bounding_box(),
                    PathSeg::Cubic(cubic) => cubic.bounding_box(),
                };
                (seg, bounds)
            })
            .collect();
        points
            .chunks_exact(2)
            .map(|p| {
                let point = Point::new(p[0], p[1]);
                let on_edge = || {
                    edges.iter().any(|(seg, b)| {
                        b.x0 <= point.x
                            && point.x <= b.x1
                            && b.y0 <= point.y
                            && point.y <= b.y1
                            && seg.nearest(point, 1e-9).distance_sq == 0.
                    })
                };
                u8::from(self.path.contains(point) || on_edge())
            })
            .collect::<Vec<_>>()
            .into()
    }

    #[napi(factory, catch_unwind)]
    pub fn outline(d: String, shape: serde_json::Value) -> napi::Result<Self> {
        let geometry = serde_json::from_value(shape).map_err(|e| failure(e.into()))?;
        let area = video_skia::scene::outline(&d, &geometry).map_err(failure)?;
        parse(&area).map(|path| Self { path }).map_err(failure)
    }

    #[napi]
    pub fn to_svg(&self) -> String {
        // A move draws no pixels but keeps an empty clip or mask active.
        if self.path.is_empty() {
            "M0 0".into()
        } else {
            self.path.to_svg()
        }
    }

    #[napi(catch_unwind)]
    pub fn combine(&self, other: &PathRegion, operation: String) -> napi::Result<Self> {
        combine(&self.path, &other.path, &operation).map_err(failure)
    }

    #[napi(catch_unwind)]
    pub fn offset(&self, distance: f64, join: String) -> napi::Result<Self> {
        offset(&self.path, distance, &join).map_err(failure)
    }
}

fn parse(d: &str) -> Result<BezPath> {
    let mut path = BezPath::new();
    for segment in SimplifyingPathParser::from(d) {
        match segment? {
            SimplePathSegment::MoveTo { x, y } => path.move_to((x, y)),
            SimplePathSegment::LineTo { x, y } => path.line_to((x, y)),
            SimplePathSegment::Quadratic { x1, y1, x, y } => path.quad_to((x1, y1), (x, y)),
            SimplePathSegment::CurveTo {
                x1,
                y1,
                x2,
                y2,
                x,
                y,
            } => path.curve_to((x1, y1), (x2, y2), (x, y)),
            SimplePathSegment::ClosePath => path.close_path(),
        }
    }
    check_range(&path)?;
    Ok(path)
}

fn coincident(a: Point, b: Point, radius: f64) -> bool {
    let scale = a.to_vec2().hypot().max(b.to_vec2().hypot()).max(radius);
    a.distance(b) <= (scale * f64::EPSILON * 16.).min(radius * 1e-6)
}

fn pair(p: Point) -> [f64; 2] {
    [p.x, p.y]
}

fn point([x, y]: [f64; 2]) -> Point {
    Point::new(x, y)
}

// A fill implicitly closes each open contour. Moves alone have no boundary.
fn contours(path: &BezPath, orient: bool) -> Result<Vec<Contour>> {
    ensure!(path.is_finite(), "non-finite path coordinates");
    let mut out = Vec::new();
    for subpath in path.subpaths() {
        let reversed;
        let subpath = if orient && subpath.area() < 0. {
            reversed = BezPath::from_vec(subpath.to_vec()).reverse_subpaths();
            reversed.elements()
        } else {
            subpath
        };
        let mut edges = Vec::new();
        let Some(PathEl::MoveTo(start)) = subpath.first() else {
            bail!("a contour needs a starting point")
        };
        let open = subpath
            .strip_suffix(&[PathEl::ClosePath])
            .unwrap_or(subpath);
        for segment in kurbo::segments(open.iter().copied()) {
            edges.push(match segment {
                PathSeg::Line(l) if l.p0 == l.p1 => continue,
                PathSeg::Line(l) => Segment::Line { to: pair(l.p1) },
                PathSeg::Quad(q) if q.p0 == q.p1 && q.p1 == q.p2 => continue,
                PathSeg::Quad(q) => Segment::Quad {
                    ctrl: pair(q.p1),
                    to: pair(q.p2),
                },
                PathSeg::Cubic(c) if c.p0 == c.p1 && c.p1 == c.p2 && c.p2 == c.p3 => continue,
                PathSeg::Cubic(c) => Segment::Cubic {
                    ctrl0: pair(c.p1),
                    ctrl1: pair(c.p2),
                    to: pair(c.p3),
                },
            });
        }
        // SVG arcs expand to cubics. Roundoff at the seam otherwise adds a
        // phantom closing line that subdivides the curve on a repeated cut.
        if let Some(Segment::Cubic { ctrl0, ctrl1, to }) = edges.last_mut() {
            let from = pair(*start);
            if (0..2).all(|i| {
                let scale = from[i].abs().max(ctrl0[i].abs()).max(ctrl1[i].abs());
                (to[i] - from[i]).abs() <= scale * f64::EPSILON * 4.
            }) {
                *to = from;
            }
        }
        if let Some(last) = edges.last() {
            if last.end_point() != pair(*start) {
                edges.push(Segment::Line { to: pair(*start) });
            }
            out.push(Contour::try_new(pair(*start), edges)?);
        }
    }
    Ok(out)
}

fn resolve(path: &BezPath, fill: FillRule) -> Result<PathRegion> {
    finish(
        Overlay::try_from_subject(&contours(path, false)?)?,
        OverlayRule::Subject,
        fill,
    )
}

fn combine(left: &BezPath, right: &BezPath, operation: &str) -> Result<PathRegion> {
    let rule = match operation {
        "union" => OverlayRule::Union,
        "subtract" => OverlayRule::Difference,
        "intersect" => OverlayRule::Intersect,
        _ => bail!("unknown path operation {operation}"),
    };
    // Resolved boundaries don't overlap, so parity preserves holes. Traverse every
    // contour in the same direction to subdivide coincident curves identically,
    // whether an edge occurs on the outside of a shape or inside a previous cut.
    finish(
        Overlay::try_new(&contours(left, true)?, &contours(right, true)?)?,
        rule,
        FillRule::EvenOdd,
    )
}

fn finish(overlay: Overlay, op: OverlayRule, fill: FillRule) -> Result<PathRegion> {
    // Offsets can generate zero-length links between adjacent fits. A lost
    // segment in an operand supplied by the caller is a precision error.
    let report = overlay.conversion_report();
    ensure!(
        report.subject.collapsed_contour_count == 0
            && (fill == FillRule::Positive || !report.subject.has_degeneracies())
            && report.clip.is_none_or(|r| !r.has_degeneracies()),
        "a path segment is too small to resolve alongside the other coordinates"
    );
    let mut path = BezPath::new();
    for contour in overlay
        .overlay(op, fill)
        .into_iter()
        .flat_map(|shape| shape.into_contours())
    {
        let (start, segments) = contour.into_parts();
        path.move_to(point(start));
        for segment in segments {
            match segment {
                Segment::Line { to } => path.line_to(point(to)),
                Segment::Quad { ctrl, to } => path.quad_to(point(ctrl), point(to)),
                Segment::Cubic { ctrl0, ctrl1, to } => {
                    path.curve_to(point(ctrl0), point(ctrl1), point(to))
                }
                Segment::Arc { .. } => bail!("unexpected rational arc in a Bézier region"),
            }
        }
        path.close_path();
    }
    check_range(&path)?;
    Ok(PathRegion { path })
}

fn check_range(path: &BezPath) -> Result<()> {
    ensure!(path.is_finite(), "non-finite region coordinates");
    let bounds = path.control_box();
    ensure!(
        [bounds.x0, bounds.y0, bounds.x1, bounds.y1]
            .iter()
            .all(|&v| (v as f32).is_finite()),
        "region exceeds the drawing coordinate range"
    );
    ensure!(
        [bounds.width(), bounds.height()]
            .iter()
            .all(|&d| d == 0. || d as f32 > 0.),
        "region is too small to draw"
    );
    Ok(())
}

// iCurve orients exteriors positively and holes negatively. Moving every directed edge
// to its right grows the ink and contracts its holes. Resolve all crossings in one sweep.
fn offset(path: &BezPath, distance: f64, join: &str) -> Result<PathRegion> {
    ensure!(distance.is_finite(), "offset requires a finite distance");
    let join = match join {
        "round" => Join::Round,
        "bevel" => Join::Bevel,
        "miter" => Join::Miter,
        _ => bail!("unknown offset join {join}"),
    };
    // When even a full step on both axes leaves every vertex and handle
    // unchanged, refitting the curves would introduce only rounding noise.
    let forward = TranslateScale::translate((distance, distance));
    let backward = TranslateScale::translate((-distance, -distance));
    if path
        .iter()
        .all(|el| forward * el == el && backward * el == el)
    {
        return Ok(PathRegion { path: path.clone() });
    }
    let mut out = BezPath::new();
    let mut part = BezPath::new();
    let radius = distance.abs();
    let tolerance = (radius / 100.).min(0.001);
    for subpath in path.subpaths() {
        let bounds = subpath.bounding_box();
        // No disk of this radius fits inside the shrinking contour.
        if subpath.area() * distance < 0. && 2. * radius >= bounds.width().min(bounds.height()) {
            continue;
        }
        let mut previous = None;
        let mut first = None;
        for segment in kurbo::segments(subpath.iter().copied()) {
            let a = segment.start();
            let b = segment.end();
            // Kurbo requires non-collinear cubics. The sweep has already resolved
            // backtracking along a straight edge.
            let c = segment.to_cubic();
            let chord = b - a;
            if matches!(segment, PathSeg::Line(_))
                || (a != b && chord.cross(c.p1 - a) == 0. && chord.cross(c.p2 - a) == 0.)
            {
                let shift = (b - a).normalize().turn_90() * (-distance);
                part.truncate(0);
                part.move_to(a + shift);
                part.line_to(b + shift);
            } else {
                // A fit below the arithmetic precision of this curve only subdivides
                // it further without improving the accuracy of its parallel.
                let scale = [c.p0, c.p1, c.p2, c.p3]
                    .into_iter()
                    .map(|p| p.x.abs().max(p.y.abs()))
                    .fold(radius, f64::max);
                let accuracy = tolerance.max(scale * f64::EPSILON * 4.);
                offset_cubic(c, -distance, accuracy, &mut part);
                // Insetting a round join by its own radius takes it back to a point.
                // Avoid retaining loops from fitting that singular parallel.
                if let (Some(PathEl::MoveTo(start)), Some(end)) = (
                    part.elements().first(),
                    part.elements().last().and_then(PathEl::end_point),
                ) && coincident(*start, end, radius)
                    && part.control_box().size().max_side() <= tolerance
                {
                    continue;
                }
            }
            let Some(PathEl::MoveTo(start)) = part.elements().first().copied() else {
                bail!("could not offset a curve")
            };
            if let Some(last) = previous {
                corner(&mut out, a, last, start, distance, join);
            } else {
                first = Some((a, start));
                out.move_to(start);
            }
            out.extend(part.iter().skip(1));
            previous = part.elements().last().and_then(PathEl::end_point);
        }
        if let (Some(last), Some((a, start))) = (previous, first) {
            corner(&mut out, a, last, start, distance, join);
            out.close_path();
        }
    }
    resolve(&out, FillRule::Positive)
}

fn corner(out: &mut BezPath, center: Point, last: Point, next: Point, distance: f64, join: Join) {
    if coincident(last, next, distance.abs()) {
        return;
    }
    let a = last - center;
    let b = next - center;
    let angle = a.cross(b).atan2(a.dot(b));
    if angle.abs() < 1e-9 {
        // Smooth joins may differ by a rounding error in the two fitted endpoints.
        out.line_to(next);
        return;
    }
    if angle * distance < 0. {
        // The parallels overlap at an inside corner. Going through the vertex gives
        // the excess loop negative winding, so the sweep removes it.
        out.line_to(center);
    } else {
        match join {
            Join::Bevel => (),
            Join::Miter => {
                let half = (a + b) * 0.5;
                // Four radii is the miter limit.
                if half.hypot() * 4. >= distance.abs() {
                    out.line_to(center + half * (distance * distance / half.hypot2()));
                }
            }
            Join::Round => {
                let r = distance.abs();
                let before = out.elements().len();
                Arc::new(center, (r, r), a.angle(), angle, 0.)
                    .to_cubic_beziers(r * 1e-6, |p, q, end| out.curve_to(p, q, end));
                if let Some(PathEl::CurveTo(_, _, end)) = out.elements_mut()[before..].last_mut() {
                    *end = next;
                    return;
                }
            }
        }
    }
    out.line_to(next);
}
