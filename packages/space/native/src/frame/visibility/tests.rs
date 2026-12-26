use super::*;
use crate::frame::area;
use crate::layout::{DOUBLE_SIDED, Instance};
use crate::store::{Lease, Stage, Surface};
use bytemuck::Zeroable;
use serde_json::json;
use std::sync::Arc;

fn vertices(width: f32) -> [Vertex; 3] {
    [[0., 0., 0., 0.], [width, 0., 0., 1.], [0., 1., 0., 2.]].map(|position| Vertex {
        position,
        color: [1.; 4],
        normal: [0., 0., 1.],
        tangent: [1., 0., 0., 1.],
        ..Vertex::zeroed()
    })
}

fn limits(bytes: u64, primitives: u32, instances: u32) -> wgpu::Limits {
    wgpu::Limits {
        max_storage_buffer_binding_size: bytes,
        max_buffer_size: bytes,
        max_blas_primitive_count: primitives,
        max_tlas_instance_count: instances,
        ..Default::default()
    }
}

#[test]
fn portable_counts_leaves_branches_and_exact_skip_offsets() {
    for n in 1..=4 {
        let bytes = (2 * n - 1) * 48;
        for delta in [-1, 0, 1] {
            let size = bytes as i64 + delta;
            for cap in [
                wgpu::Limits {
                    max_buffer_size: u64::MAX,
                    ..limits(size as u64, 0, 0)
                },
                wgpu::Limits {
                    max_storage_buffer_binding_size: u64::MAX,
                    ..limits(size as u64, 0, 0)
                },
            ] {
                let capacity = Capacity::new(false, &cap);
                let input = capacity.input(&vertices(1.), &vec![0; n * 3]);
                assert_eq!(input.cost().is_ok(), delta >= 0);
            }
        }
    }
    assert_eq!(portable::capacity(&limits(u64::MAX, 0, 0)), 1 << 23);
}

#[test]
fn hardware_checks_indexed_faces_vertices_and_expanded_strips_before_building() {
    let regular = vertices(1.);
    let thin = vertices(40.);
    let indices = [0, 1, 2];
    let input = |bytes, primitives, v: &[Vertex], i: &[u32]| {
        Capacity::new(true, &limits(bytes, primitives, 1)).input(v, i)
    };
    for limit in 2..=4 {
        assert_eq!(
            input(1, limit, &regular, &indices).cost().is_ok(),
            limit >= 3
        );
        assert_eq!(
            input(1, limit, &regular, &indices.repeat(3)).cost().is_ok(),
            limit >= 3
        );
    }
    assert!(input(1, 3, &regular, &indices.repeat(4)).cost().is_err());
    // 4 strips span seven triangles and use 21 unshared vertices.
    for delta in [-1, 0, 1] {
        let bytes = (7 * 36 + delta) as u64;
        let vertices = (21 + delta) as u32;
        assert_eq!(input(bytes, 21, &thin, &indices).cost().is_ok(), delta >= 0);
        assert_eq!(
            input(7 * 36, vertices, &thin, &indices).cost().is_ok(),
            delta >= 0
        );
    }
    assert_eq!(input(7 * 36, 21, &thin, &indices), Input::Split(7));
    assert!(
        input(7 * 36, 21, &thin, &[0, 1, 2, 0, 0, 0])
            .cost()
            .is_err()
    );
}

#[test]
fn overflow_cannot_wrap_a_group_or_a_tie_into_the_budget() {
    let cap = Capacity::new(false, &limits(u64::MAX, 0, 0));
    let huge = Input::Portable(usize::MAX / 2 + 1);
    let small = Input::Portable(1);
    let rows = [(1, huge), (1, huge), (2, huge), (3, huge), (4, small)];
    let admitted = cap.admit(rows.into_iter().map(Ok)).unwrap();
    assert_eq!(admitted, [4].into());
    let cap = Capacity::new(true, &limits(1024, 3, 2));
    let rows = [1, 2, 3, 4, 4];
    for order in [rows, [4, 3, 2, 1, 4]] {
        let keep = cap
            .admit(order.into_iter().map(|i| Ok((i, Input::Indexed))))
            .unwrap();
        assert_eq!(keep, [4].into());
    }
}

fn fixture() -> (Stage, Exposure) {
    fixture_with_cutoff(0.)
}

fn fixture_with_cutoff(cutoff: f32) -> (Stage, Exposure) {
    let stage = Stage::new(Arc::new(Lease::new()));
    for cutoff in [cutoff, 0.] {
        stage
            .add_mesh(
                bytemuck::cast_slice(&vertices(1.)),
                &[0, 1, 2],
                &Surface {
                    finish: -1,
                    glow_map: -1,
                    layers: -1,
                    glow: None,
                    cutoff,
                    blend: false,
                },
                false,
            )
            .unwrap();
    }
    let matrix = [
        1., 0., 0., 0., 0., 1., 0., 0., 0., 0., -1., 0., 0., 0., 0.5, 1.,
    ];
    let world = serde_json::from_value(json!({
        "viewProj":matrix, "view":matrix,"eye":[0,0,0.5],"right":[1,0,0],"up":[0,1,0],
        "forward":[0,0,-1],"projection":[1,1,0],"antialias":false,"tone":0,"exposure":0,
        "light":{"toward":[0,0,1],"ambient":0,"sun":[0,0,0],"sky":[0,0,0],"ground":[0,0,0],"scatter":0},
        "lights":[{"spot":true,"directional":false,"photometric":false,"position":[0,0,2],
            "direction":[0,0,-1],"color":[0,0,0],"range":4,"cosOuter":0.6,"cosInner":0.8,
            "scatter":0,"shadow":{"views":[matrix],"size":16,"intensity":1,"bias":0}}],
        "areaLights":[{"shadow":true,"center":[0,0,2],"right":[0.25,0,0],"top":[0,-0.25,0],
            "color":[12,12,12],"scatter":1}],
        "fog":{"color":[0,0,0],"near":0,"far":8,"base":0,"falloff":0,"scatter":0.1,"forward":0},
        "passes":[{"name":"extra","viewProj":matrix,"view":matrix,"eye":[0,0,0.5],
            "right":[1,0,0],"up":[0,1,0],"forward":[0,0,-1],"projection":[1,1,0],
            "clip":[0,0,0,0],"mirrored":false,"planar":false,"views":2,"exclude":[],"readers":[],
            "outputs":[{"slot":0,"channel":"color","layer":0}]}]
    })).unwrap();
    let rigid = Instance {
        flags: (CASTS_SHADOW | DOUBLE_SIDED) as f32,
        skin: -1.,
        points: -1.,
        copies: -1.,
        texture: -1.,
        normal_map: -1.,
        color: [1.; 3],
        opacity: 1.,
        roughness: 1.,
        optics: -1.,
        model_x: [1., 0., 0., -0.25],
        model_y: [0., 1., 0., -0.25],
        model_z: [0., 0., 1., 1.],
        normal_x: [1., 0., 0.],
        normal_y: [0., 1., 0.],
        normal_z: [0., 0., 1.],
        ..Instance::zeroed()
    };
    // Only the wall is visible to the camera. The skinned row forces maps
    // but lies far outside the path from the wall to the panel.
    let skin = Instance {
        skin: 0.,
        model_x: [1., 0., 0., 5.],
        ..rigid
    };
    let wall = Instance {
        flags: DOUBLE_SIDED as f32,
        model_x: [4., 0., 0., -1.],
        model_y: [0., 4., 0., -1.],
        model_z: [0., 0., 1., 0.],
        ..rigid
    };
    (
        stage,
        Exposure {
            world,
            instances: vec![wall, skin, rigid],
            palette: vec![],
            attributes: vec![],
        },
    )
}

#[test]
fn mixed_plans_share_the_budget_across_copies_and_preserve_row_identity() {
    let Ok(gpu) = crate::gpu() else { return };
    let (stage, mut e) = fixture();
    let mut meshes = stage.meshes.write().unwrap();
    let rigid = e.instances[2];
    e.instances.push(Instance { mesh: 1., ..rigid });
    e.instances.push(rigid);
    for hardware in [false, true] {
        for n in [2, 3, 4] {
            let capacity = Capacity::new(hardware, &limits((2 * n - 1) * 48, 3, n as u32));
            for mesh in meshes.iter_mut() {
                mesh.geometry = Some(Geometry::prepare(capacity, &vertices(1.), &[0, 1, 2], 0.));
            }
            for _ in 0..2 {
                let plan = PanelCasters::new(capacity, &e, &meshes, &[], &[]).unwrap();
                let mut all = plan.traced.clone();
                all.extend(&plan.mapped);
                all.sort_unstable();
                assert_eq!(all, [1, 2, 3, 4]);
                assert_eq!(plan.traced.len(), if n < 3 { 1 } else { 3 });
                assert!(
                    plan.traced
                        .iter()
                        .all(|&i| e.instances[i].skin == -1.
                            && (n >= 3 || e.instances[i].mesh == 1.))
                );
                assert!(plan.bounds.is_none());
                let traced = plan.traced(&e, &meshes).unwrap();
                if !hardware {
                    let buffer = portable::build(&gpu.device, &traced).unwrap();
                    assert_eq!(buffer.size(), (2 * traced.len() as u64 - 1) * 48);
                }
                let b = &plan.ray_bounds;
                let (lights, views) = area::lights(&e.world, &plan, 2048, 1);
                assert_eq!(lights[0].ray_count, b.len() as f32);
                assert_eq!(lights[0].first_view, (1 + b.len()) as f32);
                assert_eq!(lights[0].layer, 64.);
                assert_eq!(area::layers(1, 2048) as usize, views.len().div_ceil(64));
                e.instances[1..].reverse();
            }
        }
        let capacity = Capacity::new(hardware, &limits(48, 3, 1));
        let single = PanelCasters::new(capacity, &e, &meshes, &[], &[]).unwrap();
        assert_eq!(single.mapped, [1, 2, 4]);
        e.instances[1].skin = -1.;
        assert!(PanelCasters::new(capacity, &e, &meshes, &[], &[]).is_err());
        e.instances[1].skin = 0.;
        e.instances[4].shader = 1.;
        assert!(PanelCasters::new(capacity, &e, &meshes, &[], &[]).is_err());
        e.instances[4].shader = 0.;
    }
}

#[test]
fn mixed_overflow_matches_an_all_map_control_with_fog_a_spot_and_an_extra_camera() {
    let Ok(gpu) = crate::gpu() else { return };
    eprintln!(
        "Panel control on {}, queries={}",
        gpu.adapter,
        hardware(&gpu.device)
    );
    let (stage, mut e) = fixture();
    let render = |e: &Exposure| {
        let mut rgba = vec![0; 16 * 16 * 4];
        stage
            .render(16, 16, std::slice::from_ref(e), &[], &mut rgba)
            .unwrap();
        rgba
    };
    let rigid = e.instances[2];
    let mixed = render(&e);
    e.instances[2].skin = 0.;
    let control = render(&e);
    e.instances[2] = rigid;
    let capacity = Capacity::new(hardware(&gpu.device), &limits(47, 2, 1));
    let geometry = Geometry::prepare(capacity, &vertices(1.), &[0, 1, 2], 0.);
    assert!(geometry.input.cost().is_err());
    assert!(geometry.triangles.is_empty());
    stage.meshes.write().unwrap()[0].geometry = Some(geometry);
    let overflow = render(&e);
    assert_eq!(control, overflow, "shadow control on {}", gpu.adapter);
    e.instances[2].flags = DOUBLE_SIDED as f32;
    let open = render(&e);
    for blocked in [mixed, control] {
        assert!(
            open.iter()
                .zip(blocked)
                .any(|(&a, b)| a.saturating_sub(b) > 20)
        );
    }
}

#[test]
fn overflow_extends_fixed_map_bounds_before_sizing_the_atlas() {
    let Ok(_) = crate::gpu() else { return };
    let (stage, mut e) = fixture();
    let mut meshes = stage.meshes.write().unwrap();
    // The cutout is behind the first panel. Only the rigid caster can reach it.
    let mut second = opposite_panel();
    second.center[2] = 2.;
    e.world.area_lights.push(second);
    e.instances[1].skin = -1.;
    e.instances[1].mesh = 1.;
    e.instances[1].model_z[3] = 3.;
    meshes[1].geometry.as_mut().unwrap().cutout = true;
    for hardware in [false, true] {
        for fits in [true, false] {
            let cap = Capacity::new(
                hardware,
                &limits(if fits { 48 } else { 47 }, if fits { 3 } else { 2 }, 1),
            );
            meshes[0].geometry = Some(Geometry::prepare(cap, &vertices(1.), &[0, 1, 2], 0.));
            let plan = PanelCasters::new(cap, &e, &meshes, &[], &[]).unwrap();
            assert_eq!(plan.maps(&e.world.area_lights[0]), !fits);
            assert_eq!(
                plan.bounds.as_ref().unwrap().len(),
                if fits { 1 } else { 2 }
            );
            let (lights, views) = area::lights(&e.world, &plan, 2048, 1);
            assert!(plan.maps(&e.world.area_lights[1]));
            assert_eq!(
                views.len().div_ceil(64),
                area::layers(if fits { 1 } else { 2 }, 2048) as usize
            );
            assert_eq!(lights[0].first_view, if fits { -1. } else { 3. });
            assert_eq!(lights[0].ray_count > 0., fits);
            // Without that second panel, the cutout cannot change the
            // outcome for the lone rigid caster, even on overflow.
            e.world.area_lights[1].shadow = false;
            let single = PanelCasters::new(cap, &e, &meshes, &[], &[]);
            assert_eq!(single.is_ok(), fits);
            if let Ok(plan) = single {
                assert!(plan.mapped.is_empty());
            }
            e.world.area_lights[1].shadow = true;
        }
    }
}

fn opposite_panel() -> crate::world::AreaLamp {
    crate::world::AreaLamp {
        shadow: true,
        center: [0., 0., 4.],
        right: [0.25, 0., 0.],
        top: [0., 0.25, 0.],
        color: [12.; 3],
        scatter: 1.,
    }
}

#[test]
fn opaque_texture_retains_map_coverage_portable() {
    surface_budget(false, false);
}

#[test]
fn opaque_texture_retains_map_coverage_hardware() {
    surface_budget(false, true);
}

#[test]
fn paint_shader_retains_map_coverage_portable() {
    surface_budget(true, false);
}

#[test]
fn paint_shader_retains_map_coverage_hardware() {
    surface_budget(true, true);
}

fn surface_budget(shader: bool, queries: bool) {
    let Ok(gpu) = crate::gpu() else { return };
    eprintln!(
        "Surface budget on {}, queries={}",
        gpu.adapter,
        hardware(&gpu.device)
    );
    let cutoff = if shader { 0. } else { 0.5 };
    let (stage, mut e) = fixture_with_cutoff(cutoff);
    let mut row = e.instances[2];
    if shader {
        let program = stage
            .add_shader(
                &json!({
                    "name": "Paint", "params": [], "surface": "surface.roughness = 0.4;"
                })
                .to_string(),
            )
            .unwrap();
        e.world.shaders.push(
            serde_json::from_value(json!({
                "program": program, "params": [], "inputs": [], "texture": -1, "data": []
            }))
            .unwrap(),
        );
        row.shader = 1.;
    } else {
        row.texture = stage
            .add_texture(1, 1, &[25, 80, 200, 255], false, true)
            .unwrap() as f32;
    }
    let materials = stage.materials.read().unwrap();
    let programs = stage.programs.read().unwrap();
    let mut meshes = stage.meshes.write().unwrap();
    let cap = Capacity::new(queries, &limits(48, 3, 1));
    meshes[0].geometry = Some(Geometry::prepare(cap, &vertices(1.), &[0, 1, 2], cutoff));
    e.instances = vec![row];
    let single = PanelCasters::new(cap, &e, &meshes, &materials, &programs).unwrap();
    assert_eq!(single.traced, [0]);
    assert!(single.mapped.is_empty());
    e.instances.push(row);
    let copies = PanelCasters::new(cap, &e, &meshes, &materials, &programs).unwrap();
    assert!(copies.traced.is_empty());
    assert_eq!(copies.mapped, [0, 1]);
    assert!(copies.maps(&e.world.area_lights[0]));

    let cap = Capacity::new(queries, &limits(47, 2, 1));
    meshes[0].geometry = Some(Geometry::prepare(cap, &vertices(1.), &[0, 1, 2], cutoff));
    e.instances.pop();
    let large = PanelCasters::new(cap, &e, &meshes, &materials, &programs).unwrap();
    assert_eq!(large.mapped, [0]);
    assert!(large.traced.is_empty());

    // An oversized surface can use maps while a plain mesh still fits.
    let cap = Capacity::new(queries, &limits(48, 3, 1));
    meshes[0].geometry = Some(Geometry::prepare(
        cap,
        &vertices(1.),
        &[0, 1, 2].repeat(4),
        cutoff,
    ));
    meshes[1].geometry = Some(Geometry::prepare(cap, &vertices(1.), &[0, 1, 2], 0.));
    e.instances.push(Instance {
        mesh: 1.,
        texture: -1.,
        shader: 0.,
        ..row
    });
    for _ in 0..2 {
        let mixed = PanelCasters::new(cap, &e, &meshes, &materials, &programs).unwrap();
        assert_eq!(mixed.traced.len(), 1);
        assert_eq!(mixed.mapped.len(), 1);
        assert_eq!(e.instances[mixed.traced[0]].mesh, 1.);
        assert_eq!(e.instances[mixed.mapped[0]].mesh, 0.);
        e.instances.reverse();
    }
    // A picture whose alpha is never sampled cannot enable an atlas.
    if !shader {
        e.instances[0] = Instance { mesh: 1., ..row };
        assert!(PanelCasters::new(cap, &e, &meshes, &materials, &programs).is_err());
    }
}

#[test]
fn only_reachable_rigid_rows_spend_the_panel_budget_portable() {
    reach_budget(false);
}

#[test]
fn only_reachable_rigid_rows_spend_the_panel_budget_hardware() {
    reach_budget(true);
}

fn reach_budget(hardware: bool) {
    let Ok(_) = crate::gpu() else { return };
    let (stage, mut e) = fixture();
    let mut meshes = stage.meshes.write().unwrap();
    let front = e.instances[2];
    let mut behind = Instance { mesh: 1., ..front };
    behind.model_z[3] = 3.;
    let mut skin = e.instances[1];
    skin.model_z[3] = 3.;
    e.world.area_lights.push(opposite_panel());
    let cap = Capacity::new(hardware, &limits(48, 3, 1));
    meshes[0].geometry = Some(Geometry::prepare(cap, &vertices(1.), &[0, 1, 2], 0.));
    meshes[1].geometry = Some(Geometry::prepare(
        cap,
        &vertices(1.),
        &[0, 1, 2].repeat(4),
        0.,
    ));
    for mixed in [false, true] {
        e.instances = vec![front, behind];
        if mixed {
            e.instances.push(skin);
        }
        for _ in 0..2 {
            let plan = PanelCasters::new(cap, &e, &meshes, &[], &[]).unwrap();
            assert_eq!(plan.traced.len(), 1);
            assert_eq!(e.instances[plan.traced[0]].model_z, front.model_z);
            assert_eq!(plan.mapped.len(), usize::from(mixed));
            if mixed {
                assert_eq!(e.instances[plan.mapped[0]].skin, 0.);
                assert!(plan.bounds.is_none());
            }
            e.instances.reverse();
            e.world.area_lights.reverse();
        }
    }
    // Exclude copies before charging the mesh or combining more than 64 boxes.
    let mut copy = front;
    copy.model_z[3] = 3.;
    e.instances = vec![copy; 70];
    e.instances.push(front);
    let plan = PanelCasters::new(cap, &e, &meshes, &[], &[]).unwrap();
    assert_eq!(plan.traced, [70]);
    assert_eq!(plan.ray_bounds.len(), 1);

    // A placement behind the first panel can block the second panel alone.
    e.instances = vec![front, behind];
    // Its center is still behind both. One edge touches the second panel.
    e.instances[1].model_z[0] = 1.;
    assert!(PanelCasters::new(cap, &e, &meshes, &[], &[]).is_err());
    e.world.area_lights[1].shadow = false;
    let plan = PanelCasters::new(cap, &e, &meshes, &[], &[]).unwrap();
    assert_eq!(plan.traced, [0]);
}
