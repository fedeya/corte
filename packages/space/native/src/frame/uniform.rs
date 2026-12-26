//! A world's settings as the shaders read them: the frame's uniform and its lamps.

use bytemuck::Zeroable;

use crate::layout::{FrameUniform, LampUniform};
use crate::store::StagedSky;
use crate::world::{PictureSky, World};

fn flag(on: bool) -> f32 {
    if on { 1.0 } else { 0.0 }
}

/// The lamps, each with its shadow layer and first view, or -1.
pub(super) fn lamps(world: &World, side: u32) -> Vec<LampUniform> {
    let (mut layers, mut views) = (0, 0);
    world
        .lights
        .iter()
        .map(|lamp| {
            let first_view = views as f32;
            let shadow = lamp.shadow.as_ref();
            let layer = if let Some(map) = shadow {
                let start = layers;
                views += map.views.len();
                layers += map.layers(side);
                start as f32
            } else {
                -1.0
            };
            LampUniform {
                position: lamp.position,
                spot: flag(lamp.spot),
                direction: lamp.direction,
                cos_outer: lamp.cos_outer,
                color: lamp.color,
                range: lamp.range,
                cos_inner: lamp.cos_inner,
                layer,
                directional: flag(lamp.directional),
                photometric: flag(lamp.photometric),
                scatter: lamp.scatter,
                first_view,
                shadow_size: shadow.map_or(0.0, |s| s.size as f32),
                shadow_columns: shadow.map_or(1.0, |s| s.columns(side) as f32),
                shadow_intensity: shadow.map_or(0.0, |s| s.intensity),
                shadow_softness: shadow.and_then(|s| s.softness).unwrap_or(-1.0),
                shadow_bias: shadow.map_or(0.0, |s| s.bias),
                shadow_normal_bias: shadow.and_then(|s| s.normal_bias).unwrap_or(-1.0),
            }
        })
        .collect()
}

/// `frame` drawn `margin` pixels past the picture on each side: the same camera seeing farther
/// round, its picture's pixels in the middle of the wider one, for occlusion to find what's just
/// outside the picture.
pub(super) fn widened(frame: &FrameUniform, margin: [u32; 2]) -> FrameUniform {
    let [width, height] = frame.size;
    let margin = margin.map(|pixels| pixels as f32);
    let wide = [width + 2.0 * margin[0], height + 2.0 * margin[1]];
    let (x, y) = (width / wide[0], height / wide[1]);
    let mut view_proj = frame.view_proj;
    for column in 0..4 {
        view_proj[column * 4] *= x;
        view_proj[column * 4 + 1] *= y;
    }
    let mut projection = frame.projection;
    projection[0] *= x;
    projection[1] *= y;
    FrameUniform { view_proj, projection, size: wide, occlusion_margin: margin, ..*frame }
}

/// The frame's uniform for a world drawn `width` by `height`, one sample of `shutter`, under
/// `picture`, its sky from a picture if it has one.
pub(super) fn frame(world: &World, picture: Option<(&PictureSky, &StagedSky)>, width: u32, height: u32, shutter: super::Shutter) -> FrameUniform {
    // Every pass after the solid things works in the picture's pixels.
    let samples = 1.0;
    let shadow = world.shadow.as_ref();
    let sky = world.sky.as_ref();
    let fog = world.fog.as_ref();
    let occlusion = world.occlusion.as_ref();
    let focus = world.focus.as_ref();
    let bloom = world.bloom.as_ref();
    let outline = world.outline.as_ref();
    let rays = world.rays.as_ref();
    // 0 no sky, the light's sky and ground colors instead; 1 a drawn sky; 2 one from a picture.
    let sky_kind = if picture.is_some() { 2.0 } else if sky.is_some() { 1.0 } else { 0.0 };
    let shown = picture.map_or(sky.is_some_and(|sky| sky.shown), |(picture, _)| picture.shown);
    let turn = picture.map_or([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0], |(picture, _)| picture.turn);
    let mut frame = FrameUniform {
        view_proj: world.view_proj,
        view: world.view,
        sun_view_proj: shadow.map_or([0.0; 16], |shadow| shadow.view_proj),
        eye: world.eye,
        right: world.right,
        up: world.up,
        forward: world.forward,
        projection: world.projection,
        size: [width as f32, height as f32],
        samples,
        weight: 1.0 / shutter.samples as f32,
        toward: world.light.toward,
        ambient: world.light.ambient,
        sun: world.light.sun,
        sun_shadows: flag(shadow.is_some()),
        sky: world.light.sky,
        sky_kind,
        ground: world.light.ground,
        sky_shown: flag(shown),
        lights: world.lights.len() as f32,
        area_lights: world.area_lights.len() as f32,
        shadow_intensity: shadow.map_or(0.0, |s| s.intensity),
        shadow_bias: shadow.map_or(0.0, |s| s.bias),
        shadow_normal_bias: shadow.map_or(0.0, |s| s.normal_bias),
        tone: world.tone,
        exposure: world.exposure - shutter.output_stops,
        picture_x: [turn[0], turn[1], turn[2]],
        picture_y: [turn[3], turn[4], turn[5]],
        picture_z: [turn[6], turn[7], turn[8]],
        capture_read: flag(!world.captures.is_empty()),
        capture_hidden: [-1.0, -2.0],
        ..Zeroable::zeroed()
    };
    if let Some(shadow) = shadow {
        (frame.shadow_texel, frame.shadow_radius, frame.shadow_size, frame.shadow_depth) = (shadow.texel, shadow.radius, shadow.size as f32, shadow.depth);
    }
    if let Some(sky) = sky {
        (frame.zenith, frame.sun_radius, frame.horizon, frame.sun_glow, frame.below) = (sky.zenith, sky.sun_radius, sky.horizon, sky.glow, sky.below);
    }
    if let Some(color) = world.background {
        (frame.background, frame.background_on) = (color, 1.0);
    }
    if let Some(fog) = fog {
        (frame.fog, frame.fog_on, frame.fog_near, frame.fog_far, frame.fog_base, frame.fog_falloff) = (fog.color, 1.0, fog.near, fog.far, fog.base, fog.falloff);
        (frame.scatter, frame.scatter_forward, frame.sun_scatter) = (fog.scatter, fog.forward, world.light.scatter);
    }
    if let Some(occlusion) = occlusion {
        (frame.occlusion_radius, frame.occlusion_strength, frame.occlusion_on) = (occlusion.radius, occlusion.strength, 1.0);
    }
    if let Some(focus) = focus {
        (frame.focus_distance, frame.focus_blur, frame.focus_widest, frame.focus_on) = (focus.distance, focus.blur * samples, focus.widest * samples, 1.0);
    }
    if let Some(bloom) = bloom {
        (frame.bloom_strength, frame.bloom_threshold, frame.bloom_radius, frame.bloom_on) = (bloom.strength, bloom.threshold, bloom.radius * samples / 4.0, 1.0);
    }
    if let Some(outline) = outline {
        (frame.outline, frame.outline_width, frame.outline_depth, frame.outline_normal) = (outline.color, outline.width * samples, outline.depth, outline.normal);
    }
    if let Some(rays) = rays {
        (frame.rays_strength, frame.rays_decay, frame.rays_sun, frame.rays_on, frame.rays_visible) = (rays.strength, rays.decay, rays.sun, 1.0, flag(rays.visible));
    }
    if let Some((picture, staged)) = picture {
        // The level whose texels are as wide as the frame's pixels, so it doesn't shimmer.
        let texel = std::f32::consts::TAU / staged.width as f32;
        frame.picture_strength = picture.strength;
        frame.picture_level = (picture.pixel / texel).log2().clamp(0.0, (staged.levels - 1) as f32);
        frame.picture_blur = picture.blur;
        frame.picture_last = (staged.reflected - 1) as f32;
    }
    frame
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_picture_aligned_when_only_one_axis_has_room_for_occlusion() {
        let mut frame = FrameUniform::zeroed();
        frame.size = [8192.0, 1536.0];
        frame.projection = [1.0, 2.0, 1.0];
        frame.view_proj[0] = 1.0;
        frame.view_proj[5] = 2.0;
        let wide = widened(&frame, [0, 768]);
        assert_eq!(wide.size, [8192.0, 3072.0]);
        assert_eq!(wide.occlusion_margin, [0.0, 768.0]);
        assert_eq!(wide.projection, [1.0, 1.0, 1.0]);
        assert_eq!([wide.view_proj[0], wide.view_proj[5]], [1.0, 1.0]);
    }
}
