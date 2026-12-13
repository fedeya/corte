//! Extra cameras share the scene, its shadow maps and all scratch targets.
//! Only requested outputs survive the next view, as textures local to this exposure.
use super::post::{Kit, Post};
use super::{CLEARED, Scene, Step, run};
use crate::failure;
use crate::gpu::COLOR;
use crate::layout::{FrameUniform, Instance};

use crate::targets::Targets;
use crate::world::{CameraPass, World};
use napi::bindgen_prelude::Result;
use wgpu::util::DeviceExt;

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
        let mut views = targets.views.iter();
        let mut depths = targets.depths.iter();
        let mut planned: Vec<_> = world.passes.iter().flat_map(|camera| &camera.outputs).collect();
        planned.sort_unstable_by_key(|output| output.slot);
        planned
            .into_iter()
            .enumerate()
            .map(|(index, output)| {
                if output.slot as usize != index {
                    return Err(failure("camera output order doesn't match the shader bindings"));
                }
                let image = if output.channel == "depth" { depths.next() } else { views.next() };
                let view = image.ok_or_else(|| failure("missing camera target"))?;
                let sampler = if output.channel == "color" { &self.linear } else { &self.nearest };
                Ok(Image { view, sampler })
            })
            .collect()
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn draw(
        &self,
        scene: &Scene,
        targets: &Targets,
        encoder: &mut wgpu::CommandEncoder,
        camera: &CameraPass,
        instances: &[Instance],
        base: &FrameUniform,
        outputs: &[Image],
    ) -> Result<()> {
        let frame = FrameUniform {
            view_proj: camera.view_proj,
            view: camera.view,
            eye: camera.eye,
            right: camera.right,
            up: camera.up,
            forward: camera.forward,
            projection: camera.projection,
            clip: camera.clip,
            outline_width: 0.0,
            // One bounce: what another camera sees reflects the sky, not what the groups see.
            capture_read: 0.0,
            ..*base
        };
        let view = scene.camera(&frame, targets, camera, instances)?;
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
