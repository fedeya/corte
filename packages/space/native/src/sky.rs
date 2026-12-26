//! A sky from a picture: an equirectangular panorama of linear light, as Radiance HDR and OpenEXR
//! files hold one, made ready to light a world with. Its light from everywhere, what a matte surface
//! gets facing each way, is nine spherical harmonics; what a shiny surface reflects is the picture
//! blurred as much as each roughness blurs it, level by level, as a mipmap: a mirror's at level 0,
//! chalk's at the last. The picture itself is drawn where nothing covers, sharp or blurred.
//!
//! The middle of the picture is toward -z, ahead of a camera on +z looking at the origin; +x is a
//! quarter of the way right of it, and its top row is straight up.

use half::f16;
use std::f32::consts::PI;

/// The widest the reflected levels start at: blurred reflections need no more, and a mirror's
/// reflection on a curved surface shows the picture smaller than this.
const REFLECTED_WIDTH: usize = 1024;
/// Rays each texel of a blurred level averages, each from a level of the picture as blurred as the
/// ray's share of the lobe is wide, so few are enough without speckles.
const RAYS: u32 = 64;

/// A picture of linear RGB, row by row from the top.
pub(crate) struct Picture {
    pub(crate) width: usize,
    pub(crate) height: usize,
    pub(crate) rgb: Vec<[f32; 3]>,
}

/// A channel of light as a file or a film gives it. Light is never below 0, and a value that isn't a
/// number is none. An infinity is light past what its file could hold, as a sun in a half-float
/// EXR: the most a half holds, which adds up with the light round it where an infinity wouldn't.
pub(crate) fn light(value: f32) -> f32 {
    if value == f32::INFINITY { f32::from(f16::MAX) } else { value.max(0.0) }
}

/// The sky made ready: its reflected levels, widest first, and its light from everywhere.
pub(crate) struct Prepared {
    pub(crate) reflected: Vec<Picture>,
    /// Nine coefficients, each already weighed by how a matte surface gathers light, so that
    /// `irradiance` gives the light it shows, in the units of a sun's color.
    pub(crate) harmonics: [[f32; 4]; 9],
}

/// The direction a point of the picture shows, `u` across from its left edge and `v` down from its top.
fn direction_of(u: f32, v: f32) -> [f32; 3] {
    let (azimuth, polar) = ((u - 0.5) * 2.0 * PI, v * PI);
    let ring = polar.sin();
    [ring * azimuth.sin(), polar.cos(), -ring * azimuth.cos()]
}

/// Where a direction is in the picture.
fn place_of(direction: [f32; 3]) -> (f32, f32) {
    let [x, y, z] = direction;
    (0.5 + x.atan2(-z) / (2.0 * PI), y.clamp(-1.0, 1.0).acos() / PI)
}

/// The half of a picture, each texel the average of four, round the same horizon.
fn halved(picture: &Picture) -> Picture {
    let (width, height) = ((picture.width / 2).max(1), (picture.height / 2).max(1));
    let mut rgb = vec![[0.0; 3]; width * height];
    for y in 0..height {
        for x in 0..width {
            let mut sum = [0.0; 3];
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                let (sx, sy) = ((x * 2 + dx).min(picture.width - 1), (y * 2 + dy).min(picture.height - 1));
                let texel = picture.rgb[sy * picture.width + sx];
                for channel in 0..3 {
                    sum[channel] += texel[channel] / 4.0;
                }
            }
            rgb[y * width + x] = sum;
        }
    }
    Picture { width, height, rgb }
}

/// The picture halved until it's at most `widest` across.
pub(crate) fn fitted(mut picture: Picture, widest: usize) -> Picture {
    while picture.width > widest {
        picture = halved(&picture);
    }
    picture
}

/// The picture at a point, between its four nearest texels, round the horizon and held at the poles.
fn bilinear(picture: &Picture, u: f32, v: f32) -> [f32; 3] {
    let (w, h) = (picture.width as f32, picture.height as f32);
    let (x, y) = (u * w - 0.5, (v * h - 0.5).clamp(0.0, h - 1.0));
    let (x0, y0) = (x.floor(), y.floor());
    let (fx, fy) = (x - x0, y - y0);
    let column = |x: f32| (x as i64).rem_euclid(picture.width as i64) as usize;
    let row = |y: f32| (y as usize).min(picture.height - 1);
    let at = |x: f32, y: f32| picture.rgb[row(y) * picture.width + column(x)];
    let (a, b, c, d) = (at(x0, y0), at(x0 + 1.0, y0), at(x0, y0 + 1.0), at(x0 + 1.0, y0 + 1.0));
    std::array::from_fn(|channel| {
        let top = a[channel] + (b[channel] - a[channel]) * fx;
        let bottom = c[channel] + (d[channel] - c[channel]) * fx;
        top + (bottom - top) * fy
    })
}

/// The picture in a direction, as blurred as level `lod` of `pyramid`, between the two nearest.
fn sampled(pyramid: &[Picture], direction: [f32; 3], lod: f32) -> [f32; 3] {
    let (u, v) = place_of(direction);
    let last = (pyramid.len() - 1) as f32;
    let lod = lod.clamp(0.0, last);
    let (low, share) = (lod.floor() as usize, lod.fract());
    let finer = bilinear(&pyramid[low], u, v);
    if share <= 0.0 || low + 1 >= pyramid.len() {
        return finer;
    }
    let coarser = bilinear(&pyramid[low + 1], u, v);
    std::array::from_fn(|channel| finer[channel] + (coarser[channel] - finer[channel]) * share)
}

/// The `index`th of `count` points spread evenly over the unit square, as Hammersley's are.
fn hammersley(index: u32, count: u32) -> (f32, f32) {
    (index as f32 / count as f32, index.reverse_bits() as f32 * 2.328_306_4e-10)
}

fn normalize(v: [f32; 3]) -> [f32; 3] {
    let length = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-12);
    [v[0] / length, v[1] / length, v[2] / length]
}

fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// The picture as a surface of `roughness` reflects it straight back, as GGX spreads light,
/// `width` by `height`, each texel the average of the rays round its direction that the lobe
/// weighs most, each read from the level of `pyramid` as wide as its share of the lobe.
fn reflected(pyramid: &[Picture], roughness: f32, width: usize, height: usize) -> Picture {
    let alpha = roughness * roughness;
    let base = &pyramid[0];
    let texel_angle = 4.0 * PI / (base.width * base.height) as f32;
    let mut rgb = vec![[0.0; 3]; width * height];
    let rows: Vec<&mut [[f32; 3]]> = rgb.chunks_mut(width).collect();
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get());
    let per = rows.len().div_ceil(threads);
    let mut rows = rows.into_iter().enumerate().collect::<Vec<_>>();
    std::thread::scope(|scope| {
        while !rows.is_empty() {
            let batch: Vec<_> = rows.drain(..per.min(rows.len())).collect();
            scope.spawn(move || {
                for (y, row) in batch {
                    for (x, texel) in row.iter_mut().enumerate() {
                        let n = direction_of((x as f32 + 0.5) / width as f32, (y as f32 + 0.5) / height as f32);
                        let helper = if n[1].abs() < 0.999 { [0.0, 1.0, 0.0] } else { [1.0, 0.0, 0.0] };
                        let tangent = normalize(cross(helper, n));
                        let bitangent = cross(n, tangent);
                        let (mut sum, mut weight) = ([0.0f32; 3], 0.0f32);
                        for index in 0..RAYS {
                            let (e1, e2) = hammersley(index, RAYS);
                            let phi = 2.0 * PI * e1;
                            let cos_theta = ((1.0 - e2) / (1.0 + (alpha * alpha - 1.0) * e2)).sqrt();
                            let sin_theta = (1.0 - cos_theta * cos_theta).max(0.0).sqrt();
                            let local = [sin_theta * phi.cos(), sin_theta * phi.sin(), cos_theta];
                            let h: [f32; 3] = std::array::from_fn(|i| tangent[i] * local[0] + bitangent[i] * local[1] + n[i] * local[2]);
                            let n_dot_h = cos_theta;
                            let l: [f32; 3] = std::array::from_fn(|i| 2.0 * n_dot_h * h[i] - n[i]);
                            let n_dot_l = l[0] * n[0] + l[1] * n[1] + l[2] * n[2];
                            if n_dot_l <= 0.0 {
                                continue;
                            }
                            // With the eye straight down the normal, the ray's share of the lobe is
                            // GGX's distribution over four: the wider the share, the blurrier the level.
                            let a2 = alpha * alpha;
                            let denominator = n_dot_h * n_dot_h * (a2 - 1.0) + 1.0;
                            let distribution = a2 / (PI * denominator * denominator).max(1e-12);
                            let pdf = distribution / 4.0;
                            let ray_angle = 1.0 / (RAYS as f32 * pdf).max(1e-12);
                            let lod = 0.5 * (ray_angle / texel_angle).log2() + 1.0;
                            let color = sampled(pyramid, l, lod);
                            for channel in 0..3 {
                                sum[channel] += color[channel] * n_dot_l;
                            }
                            weight += n_dot_l;
                        }
                        *texel = sum.map(|channel| channel / weight.max(1e-12));
                    }
                }
            });
        }
    });
    Picture { width, height, rgb }
}

/// The light a matte surface gets from the picture facing each way, as nine spherical harmonics,
/// from the picture `widest` across at most. It's gathered over a grid `widest` across whatever
/// the picture's size, the picture read between its texels: a picture of a few texels gathered at
/// their centers alone would light a surface by which way it faces, even when it's one color.
fn harmonics(pyramid: &[Picture], widest: usize) -> [[f32; 4]; 9] {
    let picture = pyramid.iter().find(|level| level.width <= widest).unwrap_or(&pyramid[pyramid.len() - 1]);
    let mut sums = [[0.0f32; 3]; 9];
    let (w, h) = (widest, widest / 2);
    let cell = (2.0 * PI / w as f32) * (PI / h as f32);
    for y in 0..h {
        let v = (y as f32 + 0.5) / h as f32;
        let area = cell * (v * PI).sin();
        for x in 0..w {
            let u = (x as f32 + 0.5) / w as f32;
            let [dx, dy, dz] = direction_of(u, v);
            let basis = [
                0.282_095,
                0.488_603 * dy,
                0.488_603 * dz,
                0.488_603 * dx,
                1.092_548 * dx * dy,
                1.092_548 * dy * dz,
                0.315_392 * (3.0 * dz * dz - 1.0),
                1.092_548 * dx * dz,
                0.546_274 * (dx * dx - dy * dy),
            ];
            let color = bilinear(picture, u, v);
            for (index, value) in basis.iter().enumerate() {
                for channel in 0..3 {
                    sums[index][channel] += color[channel] * value * area;
                }
            }
        }
    }
    // A cosine lobe keeps π of the first band, 2π/3 of the second and π/4 of the third; over π,
    // light from everywhere of 1 shows a white surface as 1, as a sun of 1 facing it does.
    let bands = [1.0, 2.0 / 3.0, 2.0 / 3.0, 2.0 / 3.0, 0.25, 0.25, 0.25, 0.25, 0.25];
    let constants = [0.282_095, 0.488_603, 0.488_603, 0.488_603, 1.092_548, 1.092_548, 0.315_392, 1.092_548, 0.546_274];
    std::array::from_fn(|index| {
        let scale = bands[index] * constants[index];
        [sums[index][0] * scale, sums[index][1] * scale, sums[index][2] * scale, 0.0]
    })
}

/// The sky ready to light a world: its reflected levels and its light from everywhere.
pub(crate) fn prepare(picture: &Picture) -> Prepared {
    let base = fitted(Picture { width: picture.width, height: picture.height, rgb: picture.rgb.clone() }, REFLECTED_WIDTH);
    let mut pyramid = vec![base];
    while pyramid[pyramid.len() - 1].width > 8 && pyramid[pyramid.len() - 1].height > 4 {
        let next = halved(&pyramid[pyramid.len() - 1]);
        pyramid.push(next);
    }
    let last = (pyramid.len() - 1) as f32;
    let reflected = pyramid
        .iter()
        .enumerate()
        .map(|(level, picture)| {
            if level == 0 {
                Picture { width: picture.width, height: picture.height, rgb: picture.rgb.clone() }
            } else {
                reflected(&pyramid, level as f32 / last, picture.width, picture.height)
            }
        })
        .collect();
    Prepared { reflected, harmonics: harmonics(&pyramid, 128) }
}

/// A float as a half, rounded to the nearest, past the largest a half holds as the largest rather
/// than infinity, which would spread through a texture's filtering; a NaN is 0.
pub(crate) fn half(value: f32) -> u16 {
    let value = if value.is_nan() { 0.0 } else { value.clamp(f32::from(f16::MIN), f32::from(f16::MAX)) };
    f16::from_f32(value).to_bits()
}

/// A picture as half-float RGBA texels, opaque, for the GPU.
pub(crate) fn halves(picture: &Picture) -> Vec<u16> {
    picture.rgb.iter().flat_map(|[r, g, b]| [half(*r), half(*g), half(*b), half(1.0)]).collect()
}

/// The picture and its box-filtered halves, down to a texel, for drawing it sharp at any size.
pub(crate) fn mipmaps(picture: Picture) -> Vec<Picture> {
    let mut levels = vec![picture];
    loop {
        let last = &levels[levels.len() - 1];
        if last.width == 1 && last.height == 1 {
            break;
        }
        let next = halved(last);
        levels.push(next);
    }
    levels
}

#[cfg(test)]
mod tests {
    use super::*;

    fn uniform(width: usize, height: usize, value: f32) -> Picture {
        Picture { width, height, rgb: vec![[value; 3]; width * height] }
    }

    #[test]
    fn places_directions_where_the_picture_shows_them() {
        for direction in [[0.0, 0.0, -1.0], [1.0, 0.0, 0.0], [-1.0, 0.0, 0.0], [0.0, 0.6, -0.8]] {
            let (u, v) = place_of(direction);
            let back = direction_of(u, v);
            for axis in 0..3 {
                assert!((back[axis] - direction[axis]).abs() < 1e-5, "{direction:?} came back as {back:?}");
            }
        }
        assert!((place_of([0.0, 0.0, -1.0]).0 - 0.5).abs() < 1e-6);
        assert!((place_of([1.0, 0.0, 0.0]).0 - 0.75).abs() < 1e-6);
        assert!(place_of([0.0, 1.0, 0.0]).1 < 1e-6);
    }

    #[test]
    fn a_uniform_sky_lights_and_reflects_as_itself() {
        let prepared = prepare(&uniform(64, 32, 2.0));
        // Light from everywhere of 2 shows a white surface as 2, whichever way it faces.
        assert!((prepared.harmonics[0][0] - 2.0).abs() < 0.05, "{:?}", prepared.harmonics[0]);
        for band in &prepared.harmonics[1..] {
            assert!(band[0].abs() < 0.05, "{band:?}");
        }
        for level in &prepared.reflected {
            for texel in &level.rgb {
                assert!((texel[0] - 2.0).abs() < 0.02, "a uniform sky reflects as {texel:?}");
            }
        }
    }

    #[test]
    fn a_uniform_sky_of_a_few_texels_lights_every_way_alike() {
        for (width, height) in [(2, 1), (4, 2), (8, 4), (6, 3)] {
            let prepared = prepare(&uniform(width, height, 1.0));
            assert!((prepared.harmonics[0][0] - 1.0).abs() < 0.02, "{width}×{height}: {:?}", prepared.harmonics[0]);
            for band in &prepared.harmonics[1..] {
                assert!(band[0].abs() < 0.02, "{width}×{height}: {band:?}");
            }
        }
    }

    #[test]
    fn rough_levels_spread_a_bright_spot() {
        let mut picture = uniform(64, 32, 0.0);
        let (x, y) = (48, 16);
        picture.rgb[y * 64 + x] = [1000.0; 3];
        let prepared = prepare(&picture);
        let at = |level: &Picture, direction: [f32; 3]| bilinear(level, place_of(direction).0, place_of(direction).1)[0];
        let toward = direction_of((x as f32 + 0.5) / 64.0, (y as f32 + 0.5) / 32.0);
        let aside = [0.0, 0.0, -1.0];
        let smooth = &prepared.reflected[0];
        let rough = &prepared.reflected[prepared.reflected.len() - 1];
        assert!(at(smooth, toward) > at(rough, toward));
        assert!(at(rough, aside) > at(smooth, aside));
    }

    #[test]
    fn light_past_a_half_is_the_brightest_not_dark() {
        let given = [f32::INFINITY, f32::NEG_INFINITY, f32::NAN, -0.25, 4.0, 1e5];
        assert_eq!(given.map(light), [65504.0, 0.0, 0.0, 0.0, 4.0, 1e5]);
    }

    #[test]
    fn halves_round_trip() {
        assert_eq!(half(1.0), 0x3c00);
        assert_eq!(half(-2.0), 0xc000);
        assert_eq!(half(65504.0), 0x7bff);
        assert_eq!(half(1e9), 0x7bff);
        assert_eq!(half(0.0), 0);
        assert_eq!(half(6.0e-5), 0x03ef);
    }
}
