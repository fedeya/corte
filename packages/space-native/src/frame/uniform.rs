//! A world's settings as the shaders read them: the frame's uniform and its lamps.

use crate::layout::{FrameUniform, LampUniform, four};
use crate::store::StagedSky;
use crate::world::{Matrix, PictureSky, World};

/// The lamps, each with the layer of the spot shadow maps it casts into, or -1.
pub(super) fn lamps(world: &World) -> Vec<LampUniform> {
    let mut spot_index = 0.0;
    world
        .lights
        .iter()
        .map(|lamp| {
            let layer = if lamp.shadow.is_some() {
                spot_index += 1.0;
                spot_index - 1.0
            } else {
                -1.0
            };
            LampUniform {
                position: four(lamp.position, if lamp.spot { 1.0 } else { 0.0 }),
                direction: four(lamp.direction, lamp.cos_outer),
                color: four(lamp.color, lamp.range),
                extra: [lamp.cos_inner, layer, 0.0, 0.0],
            }
        })
        .collect()
}

/// The matrices of the spots that cast shadows, in the order of their layers.
pub(super) fn shadowed_spots(world: &World) -> Vec<&Matrix> {
    world.lights.iter().filter_map(|lamp| lamp.shadow.as_ref()).collect()
}

/// The frame's uniform for a world drawn `width` by `height`, one exposure of `exposures`, under
/// `picture`, its sky from a picture if it has one.
pub(super) fn frame(world: &World, picture: Option<(&PictureSky, &StagedSky)>, width: u32, height: u32, exposures: u32) -> FrameUniform {
    // Every pass after the solid things works in the picture's pixels.
    let samples = 1.0;
    let (w, h) = (width as f32, height as f32);
    let shadow = world.shadow.as_ref();
    let sky = world.sky.as_ref();
    // 0 no sky, the light's sky and ground colors instead; 1 a drawn sky; 2 one from a picture.
    let sky_kind = if picture.is_some() { 2.0 } else if sky.is_some() { 1.0 } else { 0.0 };
    let shown = picture.map_or(sky.is_some_and(|sky| sky.shown), |(picture, _)| picture.shown);
    let picture_values = picture.map_or([0.0; 4], |(picture, staged)| {
        // The level whose texels are as wide as the frame's pixels, so it doesn't shimmer.
        let texel = std::f32::consts::TAU / staged.width as f32;
        let level = (picture.pixel / texel).log2().clamp(0.0, (staged.levels - 1) as f32);
        [picture.strength, level, picture.blur, (staged.reflected - 1) as f32]
    });
    let turn = picture.map_or([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0], |(picture, _)| picture.turn);
    FrameUniform {
        view_proj: world.view_proj,
        view: world.view,
        sun_view_proj: shadow.map_or([0.0; 16], |shadow| shadow.view_proj),
        eye: four(world.eye, world.projection[2]),
        right: four(world.right, 0.0),
        up: four(world.up, 0.0),
        forward: four(world.forward, 0.0),
        size: [w, h, samples, 1.0 / exposures as f32],
        projection: four(world.projection, 0.0),
        toward: four(world.light.toward, world.light.ambient),
        sun: four(world.light.sun, if shadow.is_some() { 1.0 } else { 0.0 }),
        sky: four(world.light.sky, sky_kind),
        ground: four(world.light.ground, if shown { 1.0 } else { 0.0 }),
        shadow: shadow.map_or([0.0; 4], |shadow| [shadow.texel, shadow.radius, shadow.size as f32, shadow.depth]),
        counts: [world.lights.len() as f32, shadowed_spots(world).len() as f32, 0.0, 0.0],
        zenith: sky.map_or([0.0; 4], |sky| four(sky.zenith, sky.sun_radius)),
        horizon: sky.map_or([0.0; 4], |sky| four(sky.horizon, sky.glow)),
        below: sky.map_or([0.0; 4], |sky| four(sky.below, 0.0)),
        background: world.background.map_or([0.0; 4], |color| four(color, 1.0)),
        fog: world.fog.as_ref().map_or([0.0; 4], |fog| four(fog.color, 1.0)),
        fog_range: world.fog.as_ref().map_or([0.0; 4], |fog| [fog.near, fog.far, fog.base, fog.falloff]),
        occlusion: world.occlusion.as_ref().map_or([0.0; 4], |o| [o.radius, o.strength, 1.0, 0.0]),
        focus: world.focus.as_ref().map_or([0.0; 4], |focus| [focus.distance, focus.blur * samples, focus.widest * samples, 1.0]),
        bloom: world.bloom.as_ref().map_or([0.0; 4], |bloom| [bloom.strength, bloom.threshold, bloom.radius * samples / 4.0, 1.0]),
        outline: world.outline.as_ref().map_or([0.0; 4], |outline| four(outline.color, outline.width * samples)),
        outline_edges: world.outline.as_ref().map_or([0.0; 4], |outline| [outline.depth, outline.normal, 0.0, 0.0]),
        rays: world.rays.as_ref().map_or([0.0; 4], |rays| [rays.strength, rays.decay, rays.sun[0], rays.sun[1]]),
        rays_on: world.rays.as_ref().map_or([0.0; 4], |rays| [1.0, 0.0, if rays.visible { 1.0 } else { 0.0 }, 0.0]),
        look: [world.tone, world.exposure, 0.0, 0.0],
        picture: picture_values,
        picture_x: [turn[0], turn[1], turn[2], 0.0],
        picture_y: [turn[3], turn[4], turn[5], 0.0],
        picture_z: [turn[6], turn[7], turn[8], 0.0],
    }
}
