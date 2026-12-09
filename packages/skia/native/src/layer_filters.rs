//! Built-in filters on a layer's straight RGBA pixels, in the layer's own coordinate grid.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

/// A decoded, validated built-in layer filter ready to run on straight RGBA pixels.
#[derive(serde::Deserialize)]
#[serde(tag = "_tag")]
pub enum LayerFilter {
    Dither {
        #[serde(deserialize_with = "colors")]
        palette: Vec<[u8; 3]>,
        #[serde(default)]
        pattern: DitherPattern,
        #[serde(default)]
        bias: f64,
    },
    Grain {
        amount: f64,
        #[serde(default)]
        seed: f64,
    },
    Posterize {
        levels: u32,
    },
    GradientMap {
        #[serde(deserialize_with = "colors")]
        colors: Vec<[u8; 3]>,
    },
    Displace {
        amount: f64,
        size: f64,
        #[serde(default = "default_detail")]
        detail: f64,
        #[serde(default)]
        seed: f64,
        #[serde(default)]
        offset: Offset,
    },
    Holes {
        amount: f64,
        #[serde(default = "default_softness")]
        softness: f64,
        size: f64,
        #[serde(default = "default_detail")]
        detail: f64,
        #[serde(default)]
        seed: f64,
        #[serde(default)]
        offset: Offset,
    },
}

#[derive(Clone, Copy, Default, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DitherPattern {
    None,
    Bayer2,
    #[default]
    Bayer4,
    Bayer8,
}

#[derive(Default, serde::Deserialize)]
pub struct Offset {
    x: f64,
    y: f64,
}
fn default_detail() -> f64 {
    2.
}
fn default_softness() -> f64 {
    0.2
}
fn colors<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<[u8; 3]>, D::Error> {
    let values = <Vec<String> as serde::Deserialize>::deserialize(d)?;
    values
        .into_iter()
        .map(|s| {
            let c = s
                .parse::<svgtypes::Color>()
                .map_err(serde::de::Error::custom)?;
            Ok([c.red, c.green, c.blue])
        })
        .collect()
}

/// Where a layer's box sits in the cropped pixel buffer, and how many pixels one layer unit spans.
#[derive(Clone, Copy)]
pub struct Placement {
    pub box_left: f64,
    pub box_top: f64,
    pub scale: f64,
}

#[inline]
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

#[inline]
fn wrap(value: i32, size: i32) -> usize {
    value.rem_euclid(size) as usize
}

// Hash (exact MurmurHash3 match to packages/core/src/internal/hash.ts)

#[inline]
fn mixed(state: u32, word: u32) -> u32 {
    let k = word
        .wrapping_mul(0xcc9e_2d51)
        .rotate_left(15)
        .wrapping_mul(0x1b87_3593);
    (state ^ k)
        .rotate_left(13)
        .wrapping_mul(5)
        .wrapping_add(0xe654_6b64)
}

#[inline]
fn absorb(state: u32, words: u32, value: f64) -> (u32, u32) {
    if value.is_finite() && value.fract() == 0.0 && value.abs() < 2_147_483_648.0 {
        (mixed(state, (value as i32) as u32), words + 1)
    } else {
        let bits = value.to_bits();
        let lo = bits as u32;
        let hi = (bits >> 32) as u32;
        (mixed(mixed(state, lo), hi), words + 2)
    }
}

#[inline]
fn hash(seed: f64, numbers: &[f64]) -> u32 {
    let (mut state, mut words) = absorb(0, 0, seed);
    for &value in numbers {
        let (next_state, next_words) = absorb(state, words, value);
        state = next_state;
        words = next_words;
    }
    let mut h = state ^ words;
    h ^= h >> 16;
    h = h.wrapping_mul(0x85eb_ca6b);
    h ^= h >> 13;
    h = h.wrapping_mul(0xc2b2_ae35);
    h ^= h >> 16;
    h
}

// Perlin gradient noise

const FINEST: usize = 6;
const PERIOD: usize = 4096;
const PERIOD_MASK: i32 = (PERIOD - 1) as i32;
const NOISE_SAMPLES: usize = 16_384;
const NOISE_TABLES_KEPT: usize = 64;

fn seed_key(seed: f64) -> u64 {
    if seed == 0.0 {
        0.0_f64.to_bits()
    } else {
        seed.to_bits()
    }
}

fn table_of(seed: f64) -> Arc<[u16; PERIOD * 2]> {
    static TABLES: OnceLock<Mutex<HashMap<u64, Arc<[u16; PERIOD * 2]>>>> = OnceLock::new();
    let cache = TABLES.get_or_init(|| Mutex::new(HashMap::new()));
    let key = seed_key(seed);
    if let Ok(guard) = cache.lock()
        && let Some(found) = guard.get(&key)
    {
        return Arc::clone(found);
    }
    let mut order = [0u16; PERIOD];
    for (index, slot) in order.iter_mut().enumerate() {
        *slot = index as u16;
    }
    for index in (1..PERIOD).rev() {
        let other = (hash(seed, &[index as f64]) as usize) % (index + 1);
        order.swap(index, other);
    }
    let mut table = Box::new([0u16; PERIOD * 2]);
    table[..PERIOD].copy_from_slice(&order);
    table[PERIOD..].copy_from_slice(&order);
    let arc: Arc<[u16; PERIOD * 2]> = Arc::from(table);
    if let Ok(mut guard) = cache.lock() {
        if guard.len() >= NOISE_TABLES_KEPT {
            guard.clear();
        }
        guard.insert(key, Arc::clone(&arc));
    }
    arc
}

#[inline]
fn fade(t: f64) -> f64 {
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}

const GRAD_X: [f64; 8] = [1.0, -1.0, 1.0, -1.0, 1.0, -1.0, 0.0, 0.0];
const GRAD_Y: [f64; 8] = [1.0, 1.0, -1.0, -1.0, 0.0, 0.0, 1.0, -1.0];

#[inline]
fn gradient(corner: u16, x: f64, y: f64) -> f64 {
    let idx = (corner & 7) as usize;
    GRAD_X[idx] * x + GRAD_Y[idx] * y
}

#[inline]
fn single(table: &[u16; PERIOD * 2], x: f64, y: f64) -> f64 {
    let column = x.floor();
    let row = y.floor();
    let fx = x - column;
    let fy = y - row;
    let i = ((column as i64) as i32 & PERIOD_MASK) as usize;
    let j = ((row as i64) as i32 & PERIOD_MASK) as usize;
    let a = table[i] as usize + j;
    let b = table[i + 1] as usize + j;
    let u = fade(fx);
    let v = fade(fy);
    let ga = gradient(table[a], fx, fy);
    let top = ga + u * (gradient(table[b], fx - 1.0, fy) - ga);
    let ga1 = gradient(table[a + 1], fx, fy - 1.0);
    let bottom = ga1 + u * (gradient(table[b + 1], fx - 1.0, fy - 1.0) - ga1);
    top + v * (bottom - top)
}

#[inline]
fn octaves_of(detail: f64) -> usize {
    js_round(detail).clamp(1.0, FINEST as f64) as usize
}

#[inline]
fn summed_at(table: &[u16; PERIOD * 2], octaves: usize, inv_total: f64, x: f64, y: f64) -> f64 {
    let mut sum = 0.0;
    let mut strength = 1.0;
    let mut scale = 1.0;
    for octave in 0..octaves {
        let shift = octave as f64;
        sum += strength * single(table, x * scale + shift * 17.3, y * scale + shift * 31.7);
        strength *= 0.5;
        scale *= 2.0;
    }
    sum * inv_total
}

fn inv_total_of(octaves: usize) -> f64 {
    let mut total = 0.0;
    let mut strength = 1.0;
    for _ in 0..octaves {
        total += strength;
        strength *= 0.5;
    }
    1.0 / total
}

struct Spread {
    sorted: Vec<f64>,
    peak: f64,
}

fn spread_of(octaves: usize) -> &'static Spread {
    static SPREADS: [OnceLock<Spread>; FINEST] = [
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
        OnceLock::new(),
    ];
    SPREADS[octaves - 1].get_or_init(|| {
        let table = table_of(0.0);
        let inv_total = inv_total_of(octaves);
        let scale = (PERIOD as f64) / 4_294_967_296.0;
        let mut sorted = Vec::with_capacity(NOISE_SAMPLES);
        for index in 0..NOISE_SAMPLES {
            let x = (hash(1.0, &[index as f64]) as f64) * scale;
            let y = (hash(2.0, &[index as f64]) as f64) * scale;
            sorted.push(summed_at(&table, octaves, inv_total, x, y));
        }
        sorted.sort_by(f64::total_cmp);
        let low = sorted[(0.0025 * NOISE_SAMPLES as f64).floor() as usize].abs();
        let high = sorted[(0.9975 * NOISE_SAMPLES as f64).ceil() as usize - 1].abs();
        Spread {
            sorted,
            peak: low.max(high),
        }
    })
}

#[inline]
fn noise_below(octaves: usize, share: f64) -> f64 {
    let spread = spread_of(octaves);
    let index = js_round(share.clamp(0.0, 1.0) * (NOISE_SAMPLES - 1) as f64) as usize;
    (spread.sorted[index] / spread.peak).clamp(-1.0, 1.0)
}

// Dither

fn bayer(size: usize) -> Vec<f64> {
    let mut matrix = vec![vec![0usize]];
    while matrix.len() < size {
        let half = matrix.len();
        let mut next = vec![vec![0usize; half * 2]; half * 2];
        for (y, row) in next.iter_mut().enumerate() {
            for (x, cell) in row.iter_mut().enumerate() {
                let base = 4 * matrix[y % half][x % half];
                let quad = if y < half {
                    if x < half { 0 } else { 2 }
                } else if x < half {
                    3
                } else {
                    1
                };
                *cell = base + quad;
            }
        }
        matrix = next;
    }
    let denom = (size * size) as f64;
    matrix
        .into_iter()
        .flatten()
        .map(|v| (v as f64 + 0.5) / denom)
        .collect()
}

fn bayer_thresholds(pattern: DitherPattern) -> (usize, &'static [f64]) {
    static NONE: [f64; 1] = [0.5];
    static B2: OnceLock<Vec<f64>> = OnceLock::new();
    static B4: OnceLock<Vec<f64>> = OnceLock::new();
    static B8: OnceLock<Vec<f64>> = OnceLock::new();
    match pattern {
        DitherPattern::None => (1, &NONE),
        DitherPattern::Bayer2 => (2, B2.get_or_init(|| bayer(2))),
        DitherPattern::Bayer4 => (4, B4.get_or_init(|| bayer(4))),
        DitherPattern::Bayer8 => (8, B8.get_or_init(|| bayer(8))),
    }
}

#[inline]
fn light_at(r: u8, g: u8, b: u8) -> f64 {
    (f64::from(r) * 0.2126 + f64::from(g) * 0.7152 + f64::from(b) * 0.0722) / 255.0
}

fn apply_dither(
    rgba: &mut [u8],
    width: usize,
    height: usize,
    placement: Placement,
    palette: &[[u8; 3]],
    pattern: DitherPattern,
    bias: f64,
) {
    if palette.len() < 2 {
        return;
    }
    let column = js_round(-placement.box_left) as i32;
    let row = js_round(-placement.box_top) as i32;
    let steps = palette.len() - 1;
    let steps_f = steps as f64;
    let (size, thresholds) = bayer_thresholds(pattern);
    let size_i = size as i32;
    for y in 0..height {
        let across = wrap(row + y as i32, size_i) * size;
        let row_base = y * width * 4;
        for x in 0..width {
            let at = row_base + x * 4;
            let alpha = rgba[at + 3];
            if alpha == 0 {
                continue;
            }
            let threshold = thresholds[across + wrap(column + x as i32, size_i)];
            let shade = (light_at(rgba[at], rgba[at + 1], rgba[at + 2]) + bias).clamp(0.0, 1.0);
            let index = ((shade * steps_f + threshold).floor() as usize).min(steps);
            let [r, g, b] = palette[index];
            rgba[at] = r;
            rgba[at + 1] = g;
            rgba[at + 2] = b;
            rgba[at + 3] = if f64::from(alpha) / 255.0 > threshold {
                255
            } else {
                0
            };
        }
    }
}

// Match the film's seeded random function at integer grid coordinates.
fn apply_grain(rgba: &mut [u8], width: usize, placement: Placement, amount: f64, seed: f64) {
    let col = js_round(-placement.box_left);
    let row = js_round(-placement.box_top);
    for (i, p) in rgba.chunks_exact_mut(4).enumerate() {
        if p[3] == 0 {
            continue;
        }
        let h = hash(seed, &[col + (i % width) as f64, row + (i / width) as f64]);
        let delta = (f64::from(h) / f64::from(u32::MAX) - 0.5) * amount * 510.;
        for c in &mut p[..3] {
            *c = js_round(f64::from(*c) + delta) as u8;
        }
    }
}

fn apply_posterize(rgba: &mut [u8], levels: u32) {
    let steps = f64::from(levels.clamp(2, 256) - 1);
    let mut stepped = [0u8; 256];
    for (value, slot) in stepped.iter_mut().enumerate() {
        *slot = js_round((js_round((value as f64 / 255.0) * steps) / steps) * 255.0) as u8;
    }
    for pixel in rgba.as_chunks_mut::<4>().0 {
        if pixel[3] == 0 {
            continue;
        }
        pixel[0] = stepped[usize::from(pixel[0])];
        pixel[1] = stepped[usize::from(pixel[1])];
        pixel[2] = stepped[usize::from(pixel[2])];
    }
}

fn apply_gradient_map(rgba: &mut [u8], colors: &[[u8; 3]]) {
    if colors.len() < 2 {
        return;
    }
    let steps = colors.len() - 1;
    let steps_f = steps as f64;
    for pixel in rgba.as_chunks_mut::<4>().0 {
        if pixel[3] == 0 {
            continue;
        }
        let along = light_at(pixel[0], pixel[1], pixel[2]) * steps_f;
        let step = (along.floor() as usize).min(steps - 1);
        let share = along - step as f64;
        let [r0, g0, b0] = colors[step];
        let [r1, g1, b1] = colors[step + 1];
        pixel[0] = js_round(f64::from(r0) + (f64::from(r1) - f64::from(r0)) * share) as u8;
        pixel[1] = js_round(f64::from(g0) + (f64::from(g1) - f64::from(g0)) * share) as u8;
        pixel[2] = js_round(f64::from(b0) + (f64::from(b1) - f64::from(b0)) * share) as u8;
    }
}

// Displace & Holes

const TILE: usize = 16;

fn tiles_near(rgba: &[u8], width: usize, height: usize, reach: f64) -> (usize, usize, Vec<u8>) {
    let across = width.div_ceil(TILE);
    let down = height.div_ceil(TILE);
    let mut held = vec![0u8; across * down];
    for y in 0..height {
        let row = (y / TILE) * across;
        let px_row = y * width * 4;
        for x in 0..width {
            if rgba[px_row + x * 4 + 3] > 0 {
                held[row + x / TILE] = 1;
            }
        }
    }
    let by = (reach / TILE as f64).ceil() as usize;
    let mut wide = vec![0u8; across * down];
    for ty in 0..down {
        let row = ty * across;
        for tx in 0..across {
            if held[row + tx] != 1 {
                continue;
            }
            let lo = tx.saturating_sub(by);
            let hi = (tx + by).min(across - 1);
            wide[row + lo..=row + hi].fill(1);
        }
    }
    let mut near = vec![0u8; across * down];
    for tx in 0..across {
        for ty in 0..down {
            if wide[ty * across + tx] != 1 {
                continue;
            }
            let lo = ty.saturating_sub(by);
            let hi = (ty + by).min(down - 1);
            for other in lo..=hi {
                near[other * across + tx] = 1;
            }
        }
    }
    (across, down, near)
}

#[allow(clippy::too_many_arguments)]
fn apply_displace(
    rgba: &mut [u8],
    width: usize,
    height: usize,
    placement: Placement,
    amount: f64,
    size: f64,
    detail: f64,
    seed: f64,
    offset_x: f64,
    offset_y: f64,
) {
    let reach = amount * placement.scale;
    if reach <= 0.0 {
        return;
    }
    let from = rgba.to_vec();
    let octaves = octaves_of(detail);
    let table = table_of(seed);
    let inv_total = inv_total_of(octaves);
    let inv_peak = 1.0 / spread_of(octaves).peak;
    let step = 1.0 / (size * placement.scale);
    let left = (placement.box_left - 0.5) * step + offset_x / size;
    let top = (placement.box_top - 0.5) * step + offset_y / size;
    let (across, down, near) = tiles_near(&from, width, height, reach);
    let w_i = width as i32;
    let h_i = height as i32;

    for ty in 0..down {
        let y_end = ((ty + 1) * TILE).min(height);
        for tx in 0..across {
            if near[ty * across + tx] != 1 {
                continue;
            }
            let x_end = ((tx + 1) * TILE).min(width);
            for y in (ty * TILE)..y_end {
                let v = y as f64 * step - top;
                let row_px = y * width * 4;
                for x in (tx * TILE)..x_end {
                    let u = x as f64 * step - left;
                    let nx =
                        (summed_at(&table, octaves, inv_total, u, v) * inv_peak).clamp(-1.0, 1.0);
                    let ny = (summed_at(&table, octaves, inv_total, u + 57.1, v + 23.9) * inv_peak)
                        .clamp(-1.0, 1.0);
                    let sx = x as f64 - nx * reach;
                    let sy = y as f64 - ny * reach;
                    let col = sx.floor() as i32;
                    let rw = sy.floor() as i32;
                    let fx = sx - f64::from(col);
                    let fy = sy - f64::from(rw);
                    let mut sum_r = 0.0;
                    let mut sum_g = 0.0;
                    let mut sum_b = 0.0;
                    let mut sum_a = 0.0;
                    let samples = [
                        (col, rw, (1.0 - fx) * (1.0 - fy)),
                        (col + 1, rw, fx * (1.0 - fy)),
                        (col, rw + 1, (1.0 - fx) * fy),
                        (col + 1, rw + 1, fx * fy),
                    ];
                    for (px, py, weight) in samples {
                        if px < 0 || py < 0 || px >= w_i || py >= h_i || weight == 0.0 {
                            continue;
                        }
                        let idx = (py as usize * width + px as usize) * 4;
                        let opaque = (f64::from(from[idx + 3]) / 255.0) * weight;
                        sum_r += f64::from(from[idx]) * opaque;
                        sum_g += f64::from(from[idx + 1]) * opaque;
                        sum_b += f64::from(from[idx + 2]) * opaque;
                        sum_a += opaque;
                    }
                    let out = row_px + x * 4;
                    if sum_a <= 0.0 {
                        rgba[out..out + 4].fill(0);
                    } else {
                        rgba[out] = js_round(sum_r / sum_a) as u8;
                        rgba[out + 1] = js_round(sum_g / sum_a) as u8;
                        rgba[out + 2] = js_round(sum_b / sum_a) as u8;
                        rgba[out + 3] = js_round(sum_a * 255.0) as u8;
                    }
                }
            }
        }
    }
}

const EDGE_STEPS: usize = 16;

#[allow(clippy::too_many_arguments)]
fn apply_holes(
    rgba: &mut [u8],
    width: usize,
    height: usize,
    placement: Placement,
    amount: f64,
    softness: f64,
    size: f64,
    detail: f64,
    seed: f64,
    offset_x: f64,
    offset_y: f64,
) {
    if amount <= 0.0 {
        return;
    }
    if amount >= 1.0 {
        for pixel in rgba.as_chunks_mut::<4>().0 {
            pixel[3] = 0;
        }
        return;
    }
    let octaves = octaves_of(detail);
    let half = softness * amount.min(1.0 - amount);
    let mut edge = [0.0_f64; EDGE_STEPS + 1];
    for (index, slot) in edge.iter_mut().enumerate() {
        *slot = noise_below(
            octaves,
            amount - half + (2.0 * half * index as f64) / EDGE_STEPS as f64,
        );
    }
    let cleared = edge[0];
    let kept = edge[EDGE_STEPS];
    let table = table_of(seed);
    let inv_total = inv_total_of(octaves);
    let inv_peak = 1.0 / spread_of(octaves).peak;
    let step = 1.0 / (size * placement.scale);
    let left = (placement.box_left - 0.5) * step + offset_x / size;
    let top = (placement.box_top - 0.5) * step + offset_y / size;

    for y in 0..height {
        let v = y as f64 * step - top;
        let row_px = y * width * 4;
        for x in 0..width {
            let alpha_idx = row_px + x * 4 + 3;
            let alpha = rgba[alpha_idx];
            if alpha == 0 {
                continue;
            }
            let value = (summed_at(&table, octaves, inv_total, x as f64 * step - left, v)
                * inv_peak)
                .clamp(-1.0, 1.0);
            let share = if value >= kept {
                if value > cleared { 1.0 } else { 0.0 }
            } else if value <= cleared {
                0.0
            } else {
                let mut low = 0usize;
                let mut high = EDGE_STEPS;
                while high - low > 1 {
                    let middle = (low + high) >> 1;
                    if edge[middle] <= value {
                        low = middle;
                    } else {
                        high = middle;
                    }
                }
                let from = edge[low];
                let to = edge[high];
                let frac = if to > from {
                    (value - from) / (to - from)
                } else {
                    1.0
                };
                (low as f64 + frac) / EDGE_STEPS as f64
            };
            rgba[alpha_idx] = js_round(f64::from(alpha) * share) as u8;
        }
    }
}

/// Runs `filters` in order over `rgba`, `width × height` straight RGBA pixels.
pub fn apply(
    rgba: &mut [u8],
    width: u32,
    height: u32,
    placement: Placement,
    filters: &[LayerFilter],
) {
    let w = width as usize;
    let h = height as usize;
    for filter in filters {
        match filter {
            LayerFilter::Dither {
                palette,
                pattern,
                bias,
            } => apply_dither(rgba, w, h, placement, palette, *pattern, *bias),
            LayerFilter::Grain { amount, seed } => {
                apply_grain(rgba, w, placement, *amount, *seed);
            }
            LayerFilter::Posterize { levels } => apply_posterize(rgba, *levels),
            LayerFilter::GradientMap { colors } => apply_gradient_map(rgba, colors),
            LayerFilter::Displace {
                amount,
                size,
                detail,
                seed,
                offset,
            } => apply_displace(
                rgba, w, h, placement, *amount, *size, *detail, *seed, offset.x, offset.y,
            ),
            LayerFilter::Holes {
                amount,
                softness,
                size,
                detail,
                seed,
                offset,
            } => apply_holes(
                rgba, w, h, placement, *amount, *softness, *size, *detail, *seed, offset.x,
                offset.y,
            ),
        }
    }
}
