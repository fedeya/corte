use std::collections::HashMap;

use anyhow::{Context, Result, bail, ensure};
use skia_safe::{
    Paint, PaintJoin, PaintStyle, Path, PathBuilder, PathContourIter, PathFillType, PathOp,
    path_utils,
};

use crate::scene::{FillRule, path_builder};

#[derive(Default)]
struct Coordinates {
    points: HashMap<(u32, u32), (f64, f64)>,
    collapsed: bool,
}

fn bits(value: f32) -> u32 {
    if value == 0.0 { 0 } else { value.to_bits() }
}

fn distinct(a: f64, b: f64) -> bool {
    // Ignore differences on the scale of f64 arithmetic noise, such as those from SVG arcs.
    (a - b).abs() > a.abs().max(b.abs()) * f64::EPSILON * 8.0
}

fn read(d: &str, fill_rule: FillRule, coordinates: &mut Coordinates) -> Result<Path> {
    let (mut builder, complete) = path_builder(d, Some(&fill_rule), true, |x, y| {
        let point = (x as f32, y as f32);
        let key = (bits(point.0), bits(point.1));
        let (ref_x, ref_y) = *coordinates.points.entry(key).or_insert((x, y));
        coordinates.collapsed |= distinct(x, ref_x) || distinct(y, ref_y);
        point
    });
    ensure!(
        complete,
        "Skia could not read the complete path in local coordinates"
    );
    ensure!(
        builder.is_finite(),
        "path coordinates exceed Skia's finite range"
    );
    ensure!(
        !coordinates.collapsed,
        "path coordinates are too close together for Skia at this scale"
    );
    Ok(builder.detach())
}

// Results have non-overlapping contours. Encode them with winding directions so an ordinary SVG
// fill or clip has the same holes without carrying another fill-rule field.
fn write(path: Path) -> Result<String> {
    let winding = path
        .as_winding()
        .context("could not orient the region's contours")?;
    ensure!(winding.is_finite(), "region has non-finite coordinates");
    let d = winding.to_svg();
    Ok(if d.is_empty() { "M0 0".into() } else { d })
}

pub fn region(d: &str, even_odd: bool) -> Result<String> {
    let rule = if even_odd {
        FillRule::Evenodd
    } else {
        FillRule::Nonzero
    };
    let path = read(d, rule, &mut Coordinates::default())?;
    write(
        path.simplify()
            .context("could not resolve the filled contours")?,
    )
}

// A whole batch shares the parsed, resolved outline, including its holes.
pub fn membership(d: &str, points: &[f64]) -> Result<Vec<u8>> {
    let path = read(d, FillRule::Nonzero, &mut Coordinates::default())?;
    Ok(points
        .chunks_exact(2)
        .map(|p| u8::from(path.contains((p[0] as f32, p[1] as f32))))
        .collect())
}

pub fn combine(left: &str, right: &str, operation: &str) -> Result<String> {
    let op = match operation {
        "union" => PathOp::Union,
        "subtract" => PathOp::Difference,
        "intersect" => PathOp::Intersect,
        _ => bail!("unknown path operation {operation}"),
    };
    let mut coordinates = Coordinates::default();
    let left = read(left, FillRule::Nonzero, &mut coordinates)?;
    let right = read(right, FillRule::Nonzero, &mut coordinates)?;
    write(
        left.op(&right, op)
            .context("could not combine the filled regions")?,
    )
}

pub fn offset(d: &str, distance: f64, join: &str) -> Result<String> {
    let path = read(d, FillRule::Nonzero, &mut Coordinates::default())?;
    let width = (2.0 * distance.abs()) as f32;
    ensure!(
        width.is_finite() && width > 0.0,
        "offset distance is outside Skia's stroke range"
    );
    let join = match join {
        "round" => PaintJoin::Round,
        "bevel" => PaintJoin::Bevel,
        "miter" => PaintJoin::Miter,
        _ => bail!("unknown offset join {join}"),
    };
    let mut paint = Paint::default();
    paint
        .set_style(PaintStyle::Stroke)
        .set_stroke_width(width)
        .set_stroke_join(join);

    // Apply the band on both sides of each boundary, including holes. Process the contours of
    // the original region separately so intersecting bands cannot cancel by winding.
    let mut result = path.clone();
    let op = if distance > 0.0 {
        PathOp::Union
    } else {
        PathOp::Difference
    };
    for contour in PathContourIter::new(path.points(), path.verbs(), path.conic_weights()) {
        let contour = Path::raw(
            contour.points(),
            contour.verbs(),
            contour.conics(),
            PathFillType::Winding,
            false,
        );
        let mut outline = PathBuilder::new();
        ensure!(
            path_utils::fill_path_with_paint(&contour, &paint, &mut outline, None, None),
            "could not outline the region"
        );
        ensure!(outline.is_finite(), "offset has non-finite coordinates");
        result = result
            .op(&outline.detach(), op)
            .context("could not offset the filled region")?;
    }
    write(result)
}
