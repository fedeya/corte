//! Overlap-add convolution. Keep the radix-4 factorization and the rounding
//! points of the portable mix. Even tiny changes can cross a PCM threshold
//! after another filter or a gain change.
use napi::bindgen_prelude::{Error, Float32Array, Result};
use napi_derive::napi;

#[derive(Clone, Copy, Default)]
struct Complex(f64, f64);

impl Complex {
    fn conj(self) -> Self {
        Self(self.0, -self.1)
    }

    fn times(self, Self(x, y): Self) -> Self {
        Self(self.0 * x - self.1 * y, self.0 * y + self.1 * x)
    }
}

// Decimation in time. The inverse takes complex input. Forward transforms
// always take real input, so only the non-negative frequencies are needed.
fn fft<const INVERSE: bool, F: Fn(usize) -> Complex>(
    read: &F,
    first: usize,
    stride: usize,
    out: &mut [Complex],
    roots: &[[f64; 6]],
) {
    let n = out.len();
    if n == 2 {
        let a = read(first);
        let b = read(first + stride);
        out[0] = Complex(a.0 + b.0, a.1 + b.1);
        out[1] = Complex(a.0 - b.0, a.1 - b.1);
        return;
    }
    let q = n / 4;
    if q == 1 {
        let a = read(first);
        let b = read(first + stride);
        let c = read(first + 2 * stride);
        let d = read(first + 3 * stride);
        out[0] = Complex((a.0 + c.0) + (b.0 + d.0), (a.1 + c.1) + (b.1 + d.1));
        out[2] = Complex((a.0 + c.0) - (b.0 + d.0), (a.1 + c.1) - (b.1 + d.1));
        if INVERSE {
            out[1] = Complex((a.0 - c.0) - (b.1 - d.1), (a.1 - c.1) + (b.0 - d.0));
            out[3] = Complex((a.0 - c.0) + (b.1 - d.1), (a.1 - c.1) - (b.0 - d.0));
        } else {
            out[1] = Complex(a.0 - c.0, d.0 - b.0);
        }
        return;
    }
    // One row per butterfly. Successive, smaller transforms use the
    // rest of the table, shared by all four subtransforms.
    let (stage, inner) = roots.split_at(q);
    for (i, part) in out.chunks_exact_mut(q).enumerate() {
        fft::<INVERSE, _>(read, first + i * stride, 4 * stride, part, inner);
    }
    let end = if INVERSE { q } else { q / 2 + 1 };
    let (a, rest) = out.split_at_mut(q);
    let (b, rest) = rest.split_at_mut(q);
    let (c, d) = rest.split_at_mut(q);
    for (k, &[bx, by, cx, cy, dx, dy]) in stage[..end].iter().enumerate() {
        let rotate = |z: Complex, x, y: f64| z.times(Complex(x, if INVERSE { -y } else { y }));
        let (av, bv, cv, dv) = (
            a[k],
            rotate(b[k], bx, by),
            rotate(c[k], cx, cy),
            rotate(d[k], dx, dy),
        );
        let even = Complex(av.0 + cv.0, av.1 + cv.1);
        let odd = Complex(bv.0 + dv.0, bv.1 + dv.1);
        let diff = Complex(av.0 - cv.0, av.1 - cv.1);
        let turn = if INVERSE {
            Complex(dv.1 - bv.1, bv.0 - dv.0)
        } else {
            Complex(bv.1 - dv.1, dv.0 - bv.0)
        };
        a[k] = Complex(even.0 + odd.0, even.1 + odd.1);
        b[k] = Complex(diff.0 + turn.0, diff.1 + turn.1);
        let high = Complex(even.0 - odd.0, even.1 - odd.1);
        let last = Complex(diff.0 - turn.0, diff.1 - turn.1);
        if INVERSE {
            c[k] = high;
            d[k] = last;
        } else if k == 0 {
            c[0] = high;
        } else if k < q / 2 {
            // Reflect bins in the negative half back into the positive half.
            b[q - k] = high.conj();
            a[q - k] = last.conj();
        }
    }
}

#[napi]
pub fn convolve(samples: &[f32], response: &[f64], roots: &[f64]) -> Result<Float32Array> {
    let block = 1024.max(samples.len().min(response.len()));
    let size = (block + response.len().saturating_sub(1)).next_power_of_two();
    let (roots, rest) = roots.as_chunks::<6>();
    if !rest.is_empty() || roots.len() != size / 3 {
        return Err(Error::from_reason("Unexpected convolution table length"));
    }
    let mut kernel = vec![Complex::default(); size];
    fft::<false, _>(
        &|i| Complex(response.get(i).copied().unwrap_or(0.), 0.),
        0,
        1,
        &mut kernel,
        roots,
    );
    let mut spectrum = vec![Complex::default(); size];
    let mut result = vec![Complex::default(); size];
    let mut output = vec![0.; samples.len()];
    for (part, chunk) in samples.chunks(block).enumerate() {
        if chunk.iter().all(|&x| x == 0.) {
            continue;
        }
        fft::<false, _>(
            &|i| Complex(f64::from(chunk.get(i).copied().unwrap_or(0.)), 0.),
            0,
            1,
            &mut spectrum,
            roots,
        );
        for i in 0..=size / 2 {
            let product = spectrum[i].times(kernel[i]);
            spectrum[i] = product;
            if i > 0 && i < size / 2 {
                spectrum[size - i] = product.conj();
            }
        }
        fft::<true, _>(&|i| spectrum[i], 0, 1, &mut result, roots);
        for (to, z) in output[part * block..].iter_mut().zip(&result) {
            *to += z.0 / size as f64;
        }
    }
    Ok(Float32Array::from(
        output.into_iter().map(|v| v as f32).collect::<Vec<_>>(),
    ))
}
