//! Built-in layer filters on straight RGBA pixels. Skia runs whole chains on a worker.
//! The addon runs the same operations between custom passes in mixed chains.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

/// A decoded, validated built-in layer filter ready to run on straight RGBA pixels.
#[derive(serde::Deserialize)]
#[serde(transparent)]
pub struct LayerFilter(Operation);

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all_fields = "camelCase")]
enum Operation {
    Dither {
        #[serde(rename = "colors", deserialize_with = "dither_palette")]
        palette: Vec<Shade>,
        pattern: DitherPattern,
        bias: f64,
    },
    Grain {
        amount: f64,
        size: f64,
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
        detail: f64,
        seed: f64,
        offset_x: f64,
        offset_y: f64,
    },
    Holes {
        amount: f64,
        softness: f64,
        size: f64,
        detail: f64,
        seed: f64,
        offset_x: f64,
        offset_y: f64,
    },
}

fn colors<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<[u8; 3]>, D::Error> {
    let packed = <Vec<u32> as serde::Deserialize>::deserialize(d)?;
    Ok(packed
        .into_iter()
        .map(|rgb| [(rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8])
        .collect())
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum DitherPattern {
    None,
    Bayer2,
    Bayer4,
    Bayer8,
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

// ─── Hash (exact MurmurHash3 match to packages/core/src/internal/hash.ts) ─────────────────────────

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

// ─── Perlin gradient noise for Displace and Holes ────────────────────────────────────────────────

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

// ─── Dither ──────────────────────────────────────────────────────────────────────────────────────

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

// Order once when the filter is decoded. RGB breaks ties so a pixel can find its
// own color even when two different inks have the same brightness.
type Shade = (f64, [u8; 3]);

fn dither_palette<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<Shade>, D::Error> {
    let mut palette: Vec<_> = colors(d)?
        .into_iter()
        .map(|rgb @ [r, g, b]| (light_at(r, g, b), rgb))
        .collect();
    palette.sort_unstable_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    Ok(palette)
}

fn dither_color(palette: &[Shade], rgb: [u8; 3], bias: f64, threshold: f64) -> [u8; 3] {
    let [r, g, b] = rgb;
    let light = light_at(r, g, b) + bias;
    let next = palette.partition_point(|&shade| shade < (light, rgb));
    if next == 0 {
        return palette[0].1;
    }
    let (low, darker) = palette[next - 1];
    let Some(&(high, lighter)) = palette.get(next) else {
        return darker;
    };
    // The brighter ink covers (light - low) / (high - low) of a Bayer tile.
    // A constant threshold of 0.5 snaps to the nearest shade without a pattern.
    if high - light <= threshold * (high - low) {
        lighter
    } else {
        darker
    }
}

fn apply_dither(
    rgba: &mut [u8],
    width: usize,
    height: usize,
    placement: Placement,
    palette: &[Shade],
    pattern: DitherPattern,
    bias: f64,
) {
    if palette.len() < 2 {
        return;
    }
    let column = js_round(-placement.box_left) as i32;
    let row = js_round(-placement.box_top) as i32;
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
            let rgb = [rgba[at], rgba[at + 1], rgba[at + 2]];
            let [r, g, b] = dither_color(palette, rgb, bias, threshold);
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

// ─── Grain (dual co-prime 256×256 + 257×257 fixed-point tiles) ───────────────────────────────────

const GRAIN_SIDE_A: usize = 256;
const GRAIN_MASK_A: i32 = (GRAIN_SIDE_A - 1) as i32;
const GRAIN_SIDE_B: usize = 257;
const GRAIN_FIXED: f64 = 16_384.0;
const GRAIN_TILE_CAP: f64 = 0.95;
const GRAIN_MAX_DIRECT_SIZE: f64 = 16.0;
const GRAIN_CACHE_LIMIT: usize = 16;

struct GrainPair {
    a: Vec<i16>,
    b: Vec<i16>,
}

struct GrainBase {
    floats_a: Vec<f32>,
    floats_b: Vec<f32>,
    fixed: Arc<GrainPair>,
}

fn fill_raw_tile(side: usize, seed: f64) -> (Vec<f32>, Vec<i16>) {
    let mut floats = vec![0.0_f32; side * side];
    let mut fixed = vec![0_i16; side * side];
    let half_scale = std::f64::consts::FRAC_1_SQRT_2;
    for y in 0..side {
        let row = y * side;
        for x in 0..side {
            let value = ((f64::from(hash(seed, &[x as f64, y as f64])) / 4_294_967_295.0) * 2.0
                - 1.0)
                * half_scale;
            floats[row + x] = value as f32;
            fixed[row + x] = js_round(value * GRAIN_FIXED) as i16;
        }
    }
    (floats, fixed)
}

fn grain_base() -> &'static GrainBase {
    static BASE: OnceLock<GrainBase> = OnceLock::new();
    BASE.get_or_init(|| {
        let (floats_a, fixed_a) = fill_raw_tile(GRAIN_SIDE_A, 0x9e37_79b9_u32 as f64);
        let (floats_b, fixed_b) = fill_raw_tile(GRAIN_SIDE_B, 0x85eb_ca6b_u32 as f64);
        GrainBase {
            floats_a,
            floats_b,
            fixed: Arc::new(GrainPair {
                a: fixed_a,
                b: fixed_b,
            }),
        }
    })
}

fn blur_tile(source: &[f32], side: usize, kernel: &[f32], radius: isize) -> Vec<i16> {
    let side_i = side as isize;
    let mut horizontal = vec![0.0_f32; side * side];
    for y in 0..side {
        let row = y * side;
        for x in 0..side {
            let mut sum = 0.0_f32;
            for delta in -radius..=radius {
                let mut sx = x as isize + delta;
                if sx < 0 {
                    sx += side_i;
                } else if sx >= side_i {
                    sx -= side_i;
                }
                sum += source[row + sx as usize] * kernel[(delta + radius) as usize];
            }
            horizontal[row + x] = sum;
        }
    }
    let mut blurred = vec![0.0_f32; side * side];
    let mut squares = 0.0_f64;
    for y in 0..side {
        let row = y * side;
        for x in 0..side {
            let mut sum = 0.0_f32;
            for delta in -radius..=radius {
                let mut sy = y as isize + delta;
                if sy < 0 {
                    sy += side_i;
                } else if sy >= side_i {
                    sy -= side_i;
                }
                sum += horizontal[sy as usize * side + x] * kernel[(delta + radius) as usize];
            }
            blurred[row + x] = sum;
            squares += f64::from(sum) * f64::from(sum);
        }
    }
    let rms = (squares / blurred.len() as f64).sqrt();
    let target_rms = (1.0 / 3.0_f64.sqrt()) * std::f64::consts::FRAC_1_SQRT_2;
    let gain = if rms > 0.0 { target_rms / rms } else { 1.0 };
    blurred
        .into_iter()
        .map(|v| {
            let scaled = (f64::from(v) * gain).clamp(-GRAIN_TILE_CAP, GRAIN_TILE_CAP);
            js_round(scaled * GRAIN_FIXED) as i16
        })
        .collect()
}

type GrainCache = Vec<(u32, Arc<GrainPair>)>;

fn grain_tile_for(size: f64) -> Arc<GrainPair> {
    static CACHE: OnceLock<Mutex<GrainCache>> = OnceLock::new();
    let base = grain_base();
    let clamped = size.clamp(1.0, GRAIN_MAX_DIRECT_SIZE);
    let key_q = js_round(clamped * 4.0) as u32;
    if key_q <= 4 {
        return Arc::clone(&base.fixed);
    }
    let cache = CACHE.get_or_init(|| Mutex::new(Vec::new()));
    if let Ok(mut guard) = cache.lock()
        && let Some(pos) = guard.iter().position(|(k, _)| *k == key_q)
    {
        let entry = guard.remove(pos);
        let arc = Arc::clone(&entry.1);
        guard.push(entry);
        return arc;
    }
    let key = f64::from(key_q) / 4.0;
    let sigma = 0.42 * (key * key - 1.0).sqrt();
    let radius = (sigma * 2.5).ceil().max(1.0) as isize;
    let mut kernel = vec![0.0_f32; (radius * 2 + 1) as usize];
    let mut total = 0.0_f64;
    for delta in -radius..=radius {
        let w = (-((delta * delta) as f64) / (2.0 * sigma * sigma)).exp();
        kernel[(delta + radius) as usize] = w as f32;
        total += w;
    }
    for w in &mut kernel {
        *w = (f64::from(*w) / total) as f32;
    }
    let pair = Arc::new(GrainPair {
        a: blur_tile(&base.floats_a, GRAIN_SIDE_A, &kernel, radius),
        b: blur_tile(&base.floats_b, GRAIN_SIDE_B, &kernel, radius),
    });
    if let Ok(mut guard) = cache.lock() {
        if let Some(pos) = guard.iter().position(|(k, _)| *k == key_q) {
            guard.remove(pos);
        }
        guard.push((key_q, Arc::clone(&pair)));
        if guard.len() > GRAIN_CACHE_LIMIT {
            guard.remove(0);
        }
    }
    pair
}

fn apply_grain(
    rgba: &mut [u8],
    width: usize,
    height: usize,
    placement: Placement,
    amount: f64,
    size: f64,
    seed: f64,
) {
    if amount <= 0.0 {
        return;
    }
    let column = js_round(-placement.box_left) as i32;
    let row = js_round(-placement.box_top) as i32;
    let pair = grain_tile_for(size);
    let a = &pair.a;
    let b = &pair.b;
    let scale = js_round(amount * 255.0 * 256.0) as i32;
    let ox_a = (hash(seed, &[1.0, 0.0]) as i32) & GRAIN_MASK_A;
    let oy_a = (hash(seed, &[0.0, 1.0]) as i32) & GRAIN_MASK_A;
    let ox_b = (hash(seed, &[2.0, 3.0]) % (GRAIN_SIDE_B as u32)) as i32;
    let oy_b = (hash(seed, &[3.0, 2.0]) % (GRAIN_SIDE_B as u32)) as i32;

    if size <= GRAIN_MAX_DIRECT_SIZE {
        let start_x_a = column + ox_a;
        let start_x_b = wrap(column + ox_b, GRAIN_SIDE_B as i32);
        let mut y_b = wrap(row + oy_b, GRAIN_SIDE_B as i32);
        for (y, row_bytes) in rgba.chunks_exact_mut(width * 4).enumerate() {
            let row_a_off = (((row + y as i32 + oy_a) & GRAIN_MASK_A) as usize) * GRAIN_SIDE_A;
            let row_a = &a[row_a_off..row_a_off + GRAIN_SIDE_A];
            let row_b_off = y_b * GRAIN_SIDE_B;
            let row_b = &b[row_b_off..row_b_off + GRAIN_SIDE_B];
            y_b += 1;
            if y_b == GRAIN_SIDE_B {
                y_b = 0;
            }
            let mut x_b = start_x_b;
            for (x, pixel) in row_bytes.as_chunks_mut::<4>().0.iter_mut().enumerate() {
                let sample_b = i32::from(row_b[x_b]);
                x_b += 1;
                if x_b == GRAIN_SIDE_B {
                    x_b = 0;
                }
                if pixel[3] != 0 {
                    let sample_a =
                        i32::from(row_a[((start_x_a + x as i32) & GRAIN_MASK_A) as usize]);
                    let delta = ((sample_a + sample_b) * scale + 0x20_0000) >> 22;
                    pixel[0] = (i32::from(pixel[0]) + delta).clamp(0, 255) as u8;
                    pixel[1] = (i32::from(pixel[1]) + delta).clamp(0, 255) as u8;
                    pixel[2] = (i32::from(pixel[2]) + delta).clamp(0, 255) as u8;
                }
            }
        }
        return;
    }

    let step = GRAIN_MAX_DIRECT_SIZE / size;
    let mut at = 0usize;
    for y in 0..height {
        let sy = f64::from(row + y as i32) * step;
        let y0 = sy.floor() as i32;
        let fy = sy - f64::from(y0);
        let w0y = 1.0 - fy;
        let row_a0 = (((y0 + oy_a) & GRAIN_MASK_A) as usize) * GRAIN_SIDE_A;
        let row_a1 = (((y0 + 1 + oy_a) & GRAIN_MASK_A) as usize) * GRAIN_SIDE_A;
        let y_b0 = wrap(y0 + oy_b, GRAIN_SIDE_B as i32);
        let y_b1 = if y_b0 + 1 == GRAIN_SIDE_B {
            0
        } else {
            y_b0 + 1
        };
        let row_b0 = y_b0 * GRAIN_SIDE_B;
        let row_b1 = y_b1 * GRAIN_SIDE_B;
        for x in 0..width {
            if rgba[at + 3] != 0 {
                let sx = f64::from(column + x as i32) * step;
                let x0 = sx.floor() as i32;
                let fx = sx - f64::from(x0);
                let w0x = 1.0 - fx;
                let x_a0 = ((x0 + ox_a) & GRAIN_MASK_A) as usize;
                let x_a1 = ((x0 + 1 + ox_a) & GRAIN_MASK_A) as usize;
                let x_b0 = wrap(x0 + ox_b, GRAIN_SIDE_B as i32);
                let x_b1 = if x_b0 + 1 == GRAIN_SIDE_B {
                    0
                } else {
                    x_b0 + 1
                };
                let top_a = f64::from(a[row_a0 + x_a0]) * w0x + f64::from(a[row_a0 + x_a1]) * fx;
                let bot_a = f64::from(a[row_a1 + x_a0]) * w0x + f64::from(a[row_a1 + x_a1]) * fx;
                let top_b = f64::from(b[row_b0 + x_b0]) * w0x + f64::from(b[row_b0 + x_b1]) * fx;
                let bot_b = f64::from(b[row_b1 + x_b0]) * w0x + f64::from(b[row_b1 + x_b1]) * fx;
                let sum = js_round(top_a * w0y + bot_a * fy + top_b * w0y + bot_b * fy) as i32;
                let delta = (sum * scale + 0x20_0000) >> 22;
                rgba[at] = (i32::from(rgba[at]) + delta).clamp(0, 255) as u8;
                rgba[at + 1] = (i32::from(rgba[at + 1]) + delta).clamp(0, 255) as u8;
                rgba[at + 2] = (i32::from(rgba[at + 2]) + delta).clamp(0, 255) as u8;
            }
            at += 4;
        }
    }
}

// ─── Posterize & GradientMap ─────────────────────────────────────────────────────────────────────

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

// ─── Displace & Holes ────────────────────────────────────────────────────────────────────────────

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

/// Extra pixels needed on each side of the layer. Displacements add up in raster
/// space, so round only once, after the whole chain.
pub fn reach(filters: &[LayerFilter], scale: f64) -> f32 {
    filters
        .iter()
        .map(|filter| match &filter.0 {
            Operation::Displace { amount, .. } => amount * scale,
            Operation::Dither { .. }
            | Operation::Grain { .. }
            | Operation::Posterize { .. }
            | Operation::GradientMap { .. }
            | Operation::Holes { .. } => 0.,
        })
        .sum::<f64>()
        .ceil() as f32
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
        match &filter.0 {
            Operation::Dither {
                palette,
                pattern,
                bias,
            } => apply_dither(rgba, w, h, placement, palette, *pattern, *bias),
            Operation::Grain { amount, size, seed } => {
                apply_grain(rgba, w, h, placement, *amount, *size, *seed);
            }
            Operation::Posterize { levels } => apply_posterize(rgba, *levels),
            Operation::GradientMap { colors } => apply_gradient_map(rgba, colors),
            Operation::Displace {
                amount,
                size,
                detail,
                seed,
                offset_x,
                offset_y,
            } => apply_displace(
                rgba, w, h, placement, *amount, *size, *detail, *seed, *offset_x, *offset_y,
            ),
            Operation::Holes {
                amount,
                softness,
                size,
                detail,
                seed,
                offset_x,
                offset_y,
            } => apply_holes(
                rgba, w, h, placement, *amount, *softness, *size, *detail, *seed, *offset_x,
                *offset_y,
            ),
        }
    }
}

#[cfg(test)]
mod tests;
