//! The film mix is planar f32. FFmpeg and WAV take interleaved signed 16-bit
//! samples in little-endian order. Match Math.round even at negative halves.
use napi::bindgen_prelude::{Float32ArraySlice, Result, Uint8Array};
use napi_derive::napi;

#[inline]
fn sample(x: f32) -> [u8; 2] {
    let scaled = f64::from(x.clamp(-1.0, 1.0)) * 32767.0;
    ((scaled + 0.5).floor() as i16).to_le_bytes()
}

#[napi]
pub fn stereo_pcm16(left: &[f32], right: &[f32]) -> Result<Uint8Array> {
    if left.len() != right.len() {
        return Err(napi::Error::from_reason(
            "The two channels of a stereo mix must have the same length",
        ));
    }
    let mut bytes = vec![0; left.len() * 4];
    for ((&l, &r), pair) in left.iter().zip(right).zip(bytes.chunks_exact_mut(4)) {
        pair[..2].copy_from_slice(&sample(l));
        pair[2..].copy_from_slice(&sample(r));
    }
    Ok(bytes.into())
}

/// A mixer block and a source clip are separate buffers. Accumulate in JS
/// number precision and round only on storing each contribution to the bus.
#[napi]
pub fn add_samples(mut bus: Float32ArraySlice<'_>, source: &[f32], gain: f64) -> Result<()> {
    let a = bus.as_ptr_range();
    let b = source.as_ptr_range();
    if a.start < b.end && b.start < a.end {
        return Err(napi::Error::from_reason(
            "A mixer block cannot overlap a source clip",
        ));
    }
    // SAFETY: the mixer owns a private, non-shared bus for this synchronous
    // call. We reject overlapping inputs and never call back into JS.
    let bus = unsafe { bus.as_mut() };
    for (to, &sample) in bus.iter_mut().zip(source) {
        *to = (f64::from(*to) + f64::from(sample) * gain) as f32;
    }
    Ok(())
}
