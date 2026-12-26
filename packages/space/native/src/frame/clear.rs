//! Clear surfaces draw back to front. A transmitting surface samples a snapshot
//! of everything already drawn by this camera, never its own attachment.

use napi::bindgen_prelude::Result;

use super::scene::{Contacts, Payload, contact};
use super::scene::{Batch, Builder, Instances, Lit, Mode, Scene, Things, View, Volume};
use crate::targets::Targets;

pub(super) struct Clear {
    pipelines: Lit,
    transmission: Lit,
    volume: Volume,
    bounds: std::sync::OnceLock<Builder>,
    contacts: Contacts,
    launch: [std::sync::OnceLock<wgpu::ComputePipeline>; 2],
}

impl Clear {
    pub(super) fn new(things: &Things) -> Self {
        Clear { pipelines: things.lit(Mode::Blend), transmission: things.lit(Mode::Transmission), volume: things.volume(), bounds: Default::default(), contacts: things.contacts(), launch: Default::default() }
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn run(&self, scene: &Scene, view: &View, targets: &Targets, encoder: &mut wgpu::CommandEncoder, many: usize, samples: Option<&wgpu::TextureView>, current: usize) -> Result<()> {
        let image = &targets.images[current];
        let behind = &targets.images[1 - current];
        let instances = view.clears.as_ref().unwrap_or(&scene.clears);
        let batches = &instances.batches;
        // Clear surfaces use no ambient occlusion. Share its texture slot with
        // the volume, leaving the same number of material inputs on every GPU.
        let fog = (scene.world.scatters() && batches.iter().any(|batch| view.sees(batch)))
            .then(|| scene.gpu.passes.scatter.volume(scene, view, targets, encoder));
        let clear = fog.map(|atlas| scene.frame_group(&view.frame, targets, None, Some(atlas)));
        let mut coverage = super::timing::counting().then(|| super::coverage::Coverage::new(&scene.gpu.device, targets.size));
        let mut glass = None;
        let mut solids = Vec::new();
        if batches.iter().any(|b| b.volume && view.sees(b)) {
            let builder = self.bounds.get_or_init(|| Builder::new(&scene.gpu.device));
            for batch in scene.solids.batches.iter().filter(|b| view.sees(b) && b.count > 0) {
                let tree = builder.prepare(scene, view, encoder, &scene.solids, batch, &self.volume, Payload::Solid(&self.contacts))?;
                solids.push((batch, tree));
            }
        }
        let mut first = 0;
        // Stop before every pane. With MSAA the first pass also resolves the
        // composite if the very first surface is glass. Stop after a volume too: it's drawn against
        // depths of its own.
        let panes = batches.iter().enumerate().filter(|(_, b)| b.transmits && view.sees(b));
        let mut stops: Vec<usize> = panes.flat_map(|(i, b)| [i].into_iter().chain(b.volume.then_some(i + 1))).chain([batches.len()]).collect();
        stops.dedup();
        for end in stops {
            if first == end && samples.is_none() {
                continue;
            }
            let pane = first < end && batches[first].transmits && view.sees(&batches[first]);
            if pane {
                encoder.copy_texture_to_texture(image.texture().as_image_copy(), behind.texture().as_image_copy(), image.texture().size());
            }
            let background = (behind, fog.unwrap_or(&targets.normal));
            let volume = pane && batches[first].volume;
            let density = if volume { scene.density(&batches[first])? } else { None };
            let (filled, depth) = if volume {
                let batch = &batches[first];
                let builder = self.bounds.get_or_init(|| Builder::new(&scene.gpu.device));
                let payload = Payload::Volume(density.map(|column| (&targets.attributes, column)));
                let tree = builder.prepare(scene, view, encoder, instances, batch, &self.volume, payload)?;
                let depths = targets.first.as_ref().expect("volume depths");
                let paths = if solids.is_empty() { None } else {
                    Some(targets.paths.as_ref().ok_or_else(|| crate::failure("missing contact targets for a visible volume"))?)
                };
                // Both draws need the same boundary to locate a covered entry.
                // The first writes the launches, only the second reads the results.
                let entry = scene.bind_frame(&view.frame, targets, Some(background), None, Some(&tree), paths.map(|p| &p.results));
                self.first_surface(scene, view, targets, encoder, many, instances, batch, depths, paths, &entry)?;
                if let Some(paths) = paths {
                    let pipeline = self.launch[many].get_or_init(|| contact::pipeline(&scene.gpu.device, many != 0));
                    paths.trace(scene, view, targets, encoder, pipeline, &self.contacts, batch, &tree, &solids)?;
                }
                (Some(entry), depths)
            } else {
                (None, &targets.depth)
            };
            let timed = crate::frame::timing::slot();
            let color = wgpu::RenderPassColorAttachment {
                view: samples.unwrap_or(image),
                depth_slice: None,
                resolve_target: samples.map(|_| image),
                ops: wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store },
            };
            let attachments = [Some(color), coverage.as_mut().map(super::coverage::Coverage::attachment)];
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("clear"),
                color_attachments: &attachments[..if attachments[1].is_some() { 2 } else { 1 }],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: depth,
                    depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                    stencil_ops: None,
                }),
                timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::render),
                occlusion_query_set: None,
                multiview_mask: None,
            });
            if pane {
                let group = filled.as_ref().unwrap_or_else(|| glass.get_or_insert_with(|| scene.frame_group(&view.frame, targets, Some(background), None)));
                pass.set_bind_group(0, &*group, &[]);
                scene.draw_batches(&mut pass, instances, &batches[first..first+1], Some(view), |batch, shader| {
                    let pipelines = if batch.volume {
                        let volume = shader.and_then(|s| s.volume.as_ref()).unwrap_or(&self.volume);
                        let gaps = fog.is_some() && !solids.is_empty();
                        &volume.transmission[usize::from(density.is_some())][usize::from(gaps)]
                    } else {
                        shader.and_then(|s| s.transmission.as_ref()).unwrap_or(&self.transmission)
                    };
                    pipelines.get(scene.way(view, batch, shader, many == 1))
                })?;
                first += 1;
            }
            if first < end {
                pass.set_bind_group(0, clear.as_ref().unwrap_or(&view.group), &[]);
                scene.draw_batches(&mut pass, instances, &batches[first..end], Some(view), |batch, shader| {
                    let pipelines = shader.map_or(&self.pipelines, |s| &s.clear);
                    pipelines.get(scene.way(view, batch, shader, many == 1))
                })?;
            }
            first = end;
        }
        if let Some(coverage) = coverage { coverage.copy(scene.gpu, encoder); }
        Ok(())
    }

    /// The depths of `batch`'s first surface at each sample, over a copy of the solid ones.
    #[allow(clippy::too_many_arguments)]
    fn first_surface(&self, scene: &Scene, view: &View, targets: &Targets, encoder: &mut wgpu::CommandEncoder, many: usize, instances: &Instances, batch: &Batch, depths: &wgpu::TextureView, paths: Option<&contact::Paths>, entry: &wgpu::BindGroup) -> Result<()> {
        encoder.copy_texture_to_texture(targets.depth.texture().as_image_copy(), depths.texture().as_image_copy(), depths.texture().size());
        let timed = crate::frame::timing::slot();
        let entries: Vec<_> = paths.into_iter().flat_map(|p| &p.entries).map(|view| Some(wgpu::RenderPassColorAttachment {
            view, depth_slice: None, resolve_target: None,
            ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
        })).collect();
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("volume's first surface"),
            color_attachments: &entries,
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: depths,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Load, store: wgpu::StoreOp::Store }),
                stencil_ops: None,
            }),
            timestamp_writes: timed.as_ref().map(crate::frame::timing::Slot::render),
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_bind_group(0, entry, &[]);
        scene.draw_batches(&mut pass, instances, [batch], Some(view), |batch, shader| {
            let volume = shader.and_then(|s| s.volume.as_ref()).unwrap_or(&self.volume);
            let pipeline = if paths.is_some() { &volume.launch } else { &volume.first };
            pipeline.get(scene.way(view, batch, shader, many == 1))
        })
    }
}
