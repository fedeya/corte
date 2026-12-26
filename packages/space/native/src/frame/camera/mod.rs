//! Extra cameras share the scene, its shadow maps and all scratch targets.
//! Only requested outputs survive the next view, as textures local to this exposure.
use super::post::{Kit, Post};
use super::{CLEARED, Scene, Step, run};
use crate::failure;
use crate::gpu::COLOR;
use crate::layout::FrameUniform;

use crate::targets::{LayerSize, Size, Targets};
use crate::world::{CameraPass, World};
use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

// A mirror always uses the main camera's focal length in pixels. A
// projection scaled down by N/M therefore needs exactly M output pixels.
// Round the *margin*, keeping odd sides odd. At the 8192 pixel limit the
// f32 scale error is far below half a pixel. Other cameras have their own lens.
fn padded(camera: &CameraPass, projection: [f32; 3]) -> bool {
    camera.planar && camera.projection != projection
}

fn extent(camera: &CameraPass, main: Size, projection: [f32; 3]) -> Result<(u32, u32)> {
    if !padded(camera, projection) {
        return Ok((main.width, main.height));
    }
    let side = |pixels: u32, i: usize| {
        let projected = pixels as f64 * projection[i] as f64 / camera.projection[i] as f64;
        let exact = pixels as f64 + 2.0 * ((projected - pixels as f64) * 0.5).round();
        if !projected.is_finite() || exact < pixels as f64 || (exact - projected).abs() > 4.0 * f64::from(f32::EPSILON) * projected {
            return Err(failure(format!("{}: reflected projection needs a whole pixel margin on each side", camera.name)));
        }
        Ok(exact as u32)
    };
    Ok((side(main.width, 0)?, side(main.height, 1)?))
}

// Small changes in wave height should reuse the previous frame's textures.
// Grow both margins together, preserving the original pixel centers at the limit.
fn capacity(side: u32, requested: u32, limit: u32) -> u32 {
    side + (requested - side).next_multiple_of(64).min((limit - side) & !1)
}

// Allocate at most one extra set, even if the slab moves during the
// shutter. Render each padded view into its own color/depth outputs at the
// largest required extent, with the same focal length. Ordinary passes keep
// their original targets. Count each family's peak simultaneous outputs.
pub(super) fn plan(world: &World, main: &mut Size, extra: &mut Option<Size>, limit: u32) -> Result<()> {
    let mut ordinary = (0, 0);
    let mut wide = (0, 0);
    for pass in &world.passes {
        let counts = if padded(pass, world.projection) {
            let (w, h) = extent(pass, *main, world.projection)?;
            if w.max(h) > limit {
                return Err(failure(format!("{} needs a {w}×{h} reflection, limit {limit} per side. Move the camera farther from the plane or reduce displacement.", pass.name)));
            }
            let w = capacity(main.width, w, limit);
            let h = capacity(main.height, h, limit);
            let size = extra.get_or_insert(Size {
                width: w, height: h, views: 0, depths: 0, shadow: 1, lamp_maps: 0, lamp_size: 1,
                captures: 0, capture_size: 0, ..*main
            });
            size.width = size.width.max(w);
            size.height = size.height.max(h);
            size.occlusion = main.occlusion.map(|_| LayerSize::new(size.width, size.height, limit));
            &mut wide
        } else {
            &mut ordinary
        };
        for output in &pass.outputs {
            if output.channel == "depth" { counts.1 += 1 } else { counts.0 += 1 }
        }
    }
    main.views = main.views.max(ordinary.0);
    main.depths = main.depths.max(ordinary.1);
    if let Some(size) = extra {
        size.views = size.views.max(wide.0);
        size.depths = size.depths.max(wide.1);
    }
    Ok(())
}

pub(super) struct Image<'a> {
    pub(super) view: &'a wgpu::TextureView,
    pub(super) sampler: &'a wgpu::Sampler,
}

pub(super) struct Outputs {
    color: wgpu::RenderPipeline,
    depth: wgpu::RenderPipeline,
    normal: wgpu::RenderPipeline,
    mask: wgpu::RenderPipeline,
    pub(super) linear: wgpu::Sampler,
    nearest: wgpu::Sampler,
}

impl Outputs {
    pub(super) fn new(kit: &Kit) -> Self {
        let build = |name| kit.pass(name, include_str!("output.wgsl"), name, 3, COLOR);
        let sampler = |filter| kit.device.create_sampler(&wgpu::SamplerDescriptor { mag_filter: filter, min_filter: filter, ..Default::default() });
        Self {
            color: build("read_color"),
            depth: kit.pass("read_depth", include_str!("output.wgsl"), "read_depth", 3, wgpu::TextureFormat::Rg32Float),
            normal: build("read_normal"),
            mask: build("read_mask"),
            linear: sampler(wgpu::FilterMode::Linear),
            nearest: sampler(wgpu::FilterMode::Nearest),
        }
    }

    pub(super) fn bind<'a>(&'a self, world: &World, targets: &'a Targets) -> Result<Vec<Image<'a>>> {
        let mut planned = Vec::new();
        let mut ordinary = (targets.views.iter(), targets.depths.iter());
        let mut wide = targets.extra.as_ref().map(|set| (set.views.iter(), set.depths.iter()));
        for camera in &world.passes {
            let (views, depths) = if padded(camera, world.projection) {
                wide.as_mut().ok_or_else(|| failure("missing reflected camera targets"))?
            } else {
                &mut ordinary
            };
            for output in &camera.outputs {
                let image = if output.channel == "depth" { depths.next() } else { views.next() };
                let view = image.ok_or_else(|| failure("missing camera target"))?;
                let sampler = if output.channel == "color" { &self.linear } else { &self.nearest };
                planned.push((output.slot, Image { view, sampler }));
            }
        }
        planned.sort_unstable_by_key(|(slot, _)| *slot);
        planned.into_iter().enumerate().map(|(index, (slot, image))| {
            if slot as usize != index { return Err(failure("camera output order doesn't match the shader bindings")); }
            Ok(image)
        }).collect()
    }

    pub(super) fn draw(
        &self,
        scene: &Scene,
        targets: &Targets,
        encoder: &mut wgpu::CommandEncoder,
        camera: &CameraPass,
        base: &FrameUniform,
        outputs: &[Image],
    ) -> Result<()> {
        let mut frame = FrameUniform {
            view_proj: camera.view_proj,
            view: camera.view,
            eye: camera.eye,
            right: camera.right,
            up: camera.up,
            forward: camera.forward,
            projection: camera.projection,
            clip: camera.clip,
            outline_width: 0.0,
            // Secondary cameras read neither planar nor cube captures. The main
            // view uses zero for planar only and one when it also has cubes.
            // A material capture also leaves the air in front of the
            // reflecting plane to the main camera.
            capture_read: if camera.planar { -2.0 } else { -1.0 },
            ..*base
        };
        let targets = if padded(camera, base.projection) {
            let set = targets.extra.as_deref().ok_or_else(|| failure("missing reflected camera targets"))?;
            // Start from the reflected view at its own requested extent.
            // Center any excess needed by another sample on whole pixels.
            let (width, height) = extent(camera, targets.size, base.projection)?;
            frame.size = [width as f32, height as f32];
            let margin = [(set.size.width - width) / 2, (set.size.height - height) / 2];
            frame = super::uniform::widened(&frame, margin);
            frame.occlusion_margin = base.occlusion_margin;
            set
        } else {
            targets
        };
        let view = scene.camera(&frame, targets, camera);
        let wants = |channel| camera.outputs.iter().any(|out| out.channel == channel);
        let color = wants("color");
        let batches = &view.clears.as_ref().unwrap_or(&scene.clears).batches;
        let transmission = color && batches.iter().any(|b| b.transmits && view.sees(b));
        let ambient = color && scene.world.occlusion.is_some();
        let scatters = color && scene.world.scatters();
        let mut steps = if ambient { vec![Step::Occlusion, Step::Solid] } else { vec![Step::Solid] };
        if targets.size.samples > 1 && (transmission || scatters || wants("depth") || wants("normal") || wants("mask")) {
            steps.push(Step::Pick { depth: transmission || scatters || wants("depth") });
        }
        if color {
            let clear = batches.iter().any(|b| view.sees(b));
            let samples = targets.clear.as_ref().filter(|_| clear);
            steps.push(samples.map_or(Step::Composite, Step::CompositeSamples));
            if scatters {
                steps.push(Step::Scatter(samples));
            }
            if clear {
                steps.push(Step::Clear { samples, transmission });
            }
        }
        run(scene, &view, targets, encoder, &steps)?;
        let textures = [&targets.images[0], &targets.normal, &targets.depth_view];
        for output in &camera.outputs {
            let mask;
            let (pipeline, buffer) = match output.channel.as_str() {
                "color" => (&self.color, &view.frame),
                "depth" => (&self.depth, &view.frame),
                "normal" => (&self.normal, &view.frame),
                "mask" => {
                    let selected = FrameUniform { mask_layer: output.layer as f32, ..frame };
                    mask = scene.gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                        label: Some("selection"),
                        contents: bytemuck::bytes_of(&selected),
                        usage: wgpu::BufferUsages::UNIFORM,
                    });
                    (&self.mask, &mask)
                }
                _ => return Err(failure("unknown camera output")),
            };
            let post = Post { gpu: scene.gpu, targets, frame: buffer, sky: &scene.sky.group };
            post.run(encoder, &camera.name, pipeline, outputs[output.slot as usize].view, &textures, CLEARED);
        }
        Ok(())
    }
}

#[cfg(test)]
#[test]
fn moving_waves_reuse_centered_targets_up_to_the_device_limit() {
    for side in [480, 481] {
        let mut changes = 0;
        let mut last = side;
        for request in (side..=8192).step_by(2) {
            let actual = capacity(side, request, 8192);
            assert!((request..=8192).contains(&actual));
            assert_eq!((actual - side) % 2, 0);
            if last != actual { changes += 1; }
            last = actual;
        }
        assert_eq!(changes, (8192 - side).div_ceil(64));
    }
}

#[cfg(test)]
#[test]
fn reflected_extents_keep_odd_pixel_centers_and_unrelated_cameras() {
    let main = Size { width: 481, height: 271, samples: 4, shadow: 1, lamp_maps: 0, lamp_size: 1, views: 0,
        depths: 0, occlusion: None, scatter: false, fills: false, captures: 0, capture_size: 0 };
    let scale = |w: u32, h: u32| [(1011.82 / f64::from(w)) as f32, (1011.82 / f64::from(h)) as f32, 1.0];
    let projection = scale(481, 271);
    let mut pass = CameraPass {
        name: String::new(), view_proj: [0.; 16], view: [0.; 16], eye: [0.; 3], right: [0.; 3], up: [0.; 3],
        forward: [0.; 3], projection, clip: [0.; 4], mirrored: true, planar: true, views: 2, exclude: vec![], readers: vec![], outputs: vec![],
    };
    assert_eq!(extent(&pass, main, projection).unwrap(), (481, 271));
    for width in (481..8192).step_by(2) {
        pass.projection = scale(width, 505);
        assert_eq!(extent(&pass, main, projection).unwrap(), (width, 505));
    }
    pass.projection = scale(538, 505);
    assert!(extent(&pass, main, projection).is_err());
    pass.planar = false;
    assert_eq!(extent(&pass, main, projection).unwrap(), (481, 271));
}
