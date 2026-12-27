//! A tagged surface lets Skia convert SDR paints and images into linear Rec.709.
//! Only the outer layer develops the premultiplied result for its SDR parent.
use anyhow::{Context, Error, Result};
use serde::Deserialize;
use skia_safe::{self as sk, Canvas, Data, Image, Paint, RuntimeEffect, runtime_effect::ChildPtr};

#[derive(Deserialize)]
pub struct Linear {
    #[serde(default)]
    exposure: f32,
    tone: Option<Tone>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Tone {
    Agx,
    Neutral,
}

pub fn info(size: (i32, i32)) -> sk::ImageInfo {
    sk::ImageInfo::new(
        size,
        sk::ColorType::RGBAF16,
        sk::AlphaType::Premul,
        sk::ColorSpace::new_srgb_linear(),
    )
}

pub fn surface(gpu: Option<&Canvas>, size: (i32, i32)) -> Result<sk::Surface> {
    let info = info(size);
    match gpu {
        Some(canvas) => canvas.new_surface(&info, None),
        None => sk::surfaces::raster(&info, None, None),
    }
    .context("could not allocate a linear RGBA16F layer")
}

// kPlus saturates color too. Only coverage saturates here.
thread_local! {
    static PLUS: Result<RuntimeEffect, String> = RuntimeEffect::make_for_blender(
        "half4 main(half4 s, half4 d) { return half4(s.rgb + d.rgb, min(1.0, s.a + d.a)); }", None);
    static OUTPUT: Result<RuntimeEffect, String> = RuntimeEffect::make_for_shader(OUTPUT_SHADER, None);
}

pub fn blend(paint: &mut Paint, mode: sk::BlendMode, linear: bool) -> Result<()> {
    if linear && mode == sk::BlendMode::Plus {
        let blender = PLUS
            .with(|effect| effect.clone())
            .map_err(Error::msg)?
            .make_blender(Data::new_empty(), None)
            .context("could not bind linear plus")?;
        paint.set_blender(blender);
    } else {
        paint.set_blend_mode(mode);
    }
    Ok(())
}

// Skia's raster pipeline still samples the image and runs masked stages for
// clear pixels. Skip empty blocks before running the output shader. Its result
// depends on a single texel and is exactly zero at zero coverage. Never read
// back a GPU texture or build a complex region for a dense image.
fn coverage(image: &Image) -> Option<sk::Region> {
    const BLOCK: usize = 16;
    let pixels = image.peek_pixels()?;
    let bytes = pixels.bytes()?;
    let stride = pixels.row_bytes();
    let width = image.width() as usize;
    let height = image.height() as usize;
    let mut runs = Vec::new();
    let mut covered = 0;
    for top in (0..height).step_by(BLOCK) {
        let bottom = (top + BLOCK).min(height);
        let mut start = None;
        for left in (0..width).step_by(BLOCK) {
            let right = (left + BLOCK).min(width);
            // Premultiplied RGBA16F. Test the two alpha bytes without rounding.
            let occupied = (top..bottom).any(|y| {
                bytes[y * stride + left * 8..y * stride + right * 8]
                    .chunks_exact(8)
                    .any(|p| p[6] != 0 || p[7] != 0)
            });
            if occupied {
                covered += (right - left) * (bottom - top);
                if covered > width * height / 2 {
                    return None;
                }
                start.get_or_insert(left);
            }
            if (!occupied || right == width)
                && let Some(x) = start.take()
            {
                let end = if occupied { right } else { left };
                runs.push(sk::IRect::new(
                    x as i32,
                    top as i32,
                    end as i32,
                    bottom as i32,
                ));
            }
        }
    }
    let mut region = sk::Region::new();
    region.set_rects(&runs);
    Some(region)
}

impl Linear {
    pub fn develop(&self, image: Image, gpu: Option<&Canvas>) -> Result<Image> {
        let source = image
            .to_raw_shader(None, sk::FilterMode::Nearest, None)
            .context("could not sample the linear layer")?;
        let tone: f32 = match self.tone {
            Some(Tone::Agx) => 1.,
            Some(Tone::Neutral) => 2.,
            None => 0.,
        };
        let uniforms = [self.exposure.exp2().to_ne_bytes(), tone.to_ne_bytes()].concat();
        let children = vec![ChildPtr::Shader(source)];
        let shader = OUTPUT
            .with(|effect| effect.clone())
            .map_err(Error::msg)?
            .make_shader(Data::new_with_owner(uniforms), &children, None)
            .context("could not bind linear output")?;
        let mut paint = Paint::default();
        paint.set_shader(shader).set_blend_mode(sk::BlendMode::Src);
        let mut out = crate::runtime_shader::surface(gpu, (image.width(), image.height()))?;
        if gpu.is_none()
            && let Some(region) = coverage(&image)
        {
            out.canvas().clear(sk::Color::TRANSPARENT);
            out.canvas().clip_region(&region, None);
        }
        out.canvas().draw_paint(&paint);
        Ok(out.image_snapshot())
    }
}

// SkSL counterparts of Space's straight.wgsl (three.js AgX and Khronos PBR Neutral).
const OUTPUT_SHADER: &str = r#"
uniform shader picture;
uniform float gain;
uniform float tone;

float3 agx(float3 light) {
    float3x3 to2020 = float3x3(.6274,.0691,.0164, .3293,.9195,.088, .0433,.0113,.8956);
    float3x3 from2020 = float3x3(1.6605,-.1246,-.0182, -.5876,1.1329,-.1006, -.0728,-.0083,1.1187);
    float3x3 inset = float3x3(.856627153,.137318973,.111898213, .095121241,.761241991,.076799419, .048251606,.101439036,.811302368);
    float3x3 outset = float3x3(1.127100582,-.141329763,-.141329763, -.110606643,1.157823702,-.110606643, -.016493939,-.016493939,1.251936407);
    float3 x = clamp((log2(max(inset * (to2020 * light), 1e-10)) + 12.47393) / 16.499999, 0., 1.);
    float3 x2 = x*x, x4 = x2*x2;
    float3 c = 15.5*x4*x2 - 40.14*x4*x + 31.96*x4 - 6.868*x2*x + .4298*x2 + .1191*x - .00232;
    return from2020 * pow(max(outset * c, 0.), float3(2.2));
}

float3 neutral(float3 light) {
    float x = min(light.r, min(light.g, light.b));
    float3 c = light - (x < .08 ? x - 6.25*x*x : .04);
    float peak = max(c.r, max(c.g, c.b));
    if (peak < .76) return c;
    float roll = 1. - .24*.24 / (peak + .24 - .76);
    return mix(c * (roll / peak), float3(roll), 1. - 1. / (.15*(peak-roll) + 1.));
}

half4 main(float2 p) {
    float4 c = picture.eval(p);
    if (c.a <= 0.) return half4(0.);
    float3 light = clamp(c.rgb / c.a * gain, 0., 65504.);
    if (tone > 1.5) light = neutral(light);
    else if (tone > .5) light = agx(light);
    light = clamp(light, 0., 1.);
    float3 rgb = mix(12.92*light, 1.055*pow(light, float3(1./2.4))-.055, step(.0031308, light));
    return half4(rgb*c.a, c.a);
}
"#;
