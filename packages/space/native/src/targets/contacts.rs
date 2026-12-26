//! Check admission against both the expected layout and textures on the device.
use super::*;
use crate::frame::Exposure;
use crate::layout::{CLEAR, Instance, TRANSMITS, VOLUME};
use bytemuck::Zeroable;

fn size(width: u32, height: u32, samples: u32) -> Size {
    Size { width, height, samples, shadow: 1, lamp_maps: 0, lamp_size: 1, views: 0, depths: 0, occlusion: None, scatter: false, fills: true, captures: 0, capture_size: 0 }
}

fn solid() -> Instance {
    Instance { copies: -1., ..Instance::zeroed() }
}

fn volume(dispersed: bool) -> Instance {
    Instance { flags: (CLEAR | TRANSMITS | VOLUME) as f32, optics: if dispersed { -3. } else { -2. }, ..solid() }
}

fn exposure(instances: Vec<Instance>) -> Exposure {
    let world = serde_json::from_value(serde_json::json!({
        "antialias": true, "viewProj": ([0; 16]), "view": ([0; 16]),
        "eye": ([0; 3]), "right": ([0; 3]), "up": ([0; 3]), "forward": ([0; 3]), "projection": ([0; 3]),
        "light": {"toward": ([0; 3]), "ambient": 0, "sun": ([0; 3]), "sky": ([0; 3]), "ground": ([0; 3]), "scatter": 0},
        "lights": [], "areaLights": [], "tone": 0, "exposure": 0
    })).unwrap();
    let mut palette = vec![0.; 32];
    palette[19] = 0.4;
    Exposure { world, instances, palette, attributes: vec![] }
}

fn plan(exposure: &Exposure) -> PathPlan {
    let mut paths = PathPlan::default();
    paths.include(exposure).unwrap();
    paths
}

#[test]
fn only_a_volume_and_a_solid_seen_together_need_paths() {
    let frame = size(1920, 1080, 4);
    let bare = volume(false);
    let rainbow = volume(true);
    let glass = Instance { flags: (CLEAR | TRANSMITS) as f32, ..solid() };
    for rows in [vec![solid(), glass], vec![bare, glass], vec![bare, rainbow], vec![Instance { views: 2., ..solid() }, rainbow]] {
        assert_eq!(plan(&exposure(rows)).bytes(frame), 0);
    }
    let mut separate = plan(&exposure(vec![solid()]));
    separate.include(&exposure(vec![rainbow])).unwrap();
    assert_eq!(separate.bytes(frame), 0);
    for (samples, single, dispersed) in [(1, 100, 228), (4, 244, 372)] {
        for (rows, stride) in [
            (vec![bare, bare], single),
            (vec![rainbow], dispersed),
            (vec![bare, rainbow], dispersed),
            (vec![rainbow, bare], dispersed),
        ] {
            let mut shot = exposure(rows);
            shot.instances.push(solid());
            let mut paths = plan(&shot);
            paths.include(&shot).unwrap();
            assert_eq!(paths.bytes(Size { samples, ..frame }), 1920 * 1080 * stride);
        }
    }
}

#[test]
fn cameras_share_screen_paths_and_all_capture_faces_share_one_square_set() {
    let frame = Size { captures: 2, capture_size: 64, ..size(103, 57, 4) };
    let mut shot = exposure(vec![solid(), volume(false), Instance { views: 2., unlit: 12., shader: 7., ..volume(true) }]);
    for _ in 0..2 {
        shot.world.captures.push(crate::world::Capture { near: 0.1, center: [0.; 3], hides: [0; 2], reflects: true, bounce: false });
    }
    let single = 103 * 57 * 244 + 64 * 64 * 100;
    let mixed = 103 * 57 * 372 + 64 * 64 * 100;
    for (channel, exclude, readers, expected) in [
        ("depth", vec![], vec![], single),
        ("color", vec![3], vec![], single),
        ("color", vec![], vec![7], single),
        ("color", vec![], vec![], mixed),
        ("color", vec![], vec![], mixed),
    ] {
        shot.world.passes.push(crate::world::CameraPass {
            name: String::new(), view_proj: [0.; 16], view: [0.; 16], eye: [0.; 3], right: [0.; 3], up: [0.; 3],
            forward: [0.; 3], projection: [0.; 3], clip: [0.; 4], mirrored: false, planar: false, views: 2, exclude, readers,
            outputs: vec![crate::world::PassOutput { slot: 0, channel: channel.into(), layer: 0 }],
        });
        assert_eq!(plan(&shot).bytes(frame), expected);
    }
    let mut paths = plan(&shot);
    paths.include(&exposure(vec![solid(), volume(true)])).unwrap();
    assert_eq!(paths.bytes(frame), mixed);
    shot.instances[2].views = 0.;
    assert_eq!(plan(&shot).bytes(frame), 103 * 57 * 372 + 64 * 64 * 228);
}

#[test]
fn admission_counts_scratch_once_per_active_frame_and_allows_one_oversized_frame() {
    let simple = plan(&exposure(vec![solid(), volume(false)]));
    let dispersed = plan(&exposure(vec![solid(), volume(true)]));
    for (frame, paths, count) in [
        (size(800, 450, 4), &PathPlan::default(), 3),
        (size(640, 360, 4), &simple, 3),
        (size(640, 360, 4), &dispersed, 2),
        (size(800, 450, 4), &simple, 1),
        (size(1920, 1080, 4), &dispersed, 1),
    ] {
        let mut state = Pool::new().state.into_inner().unwrap();
        let bytes = paths.bytes(frame);
        for _ in 0..count {
            assert!(state.reserve(frame, bytes));
        }
        assert!(!state.reserve(frame, bytes));
        for _ in 0..count {
            state.release(frame, bytes);
        }
        assert_eq!((state.in_flight, state.active_bytes), (0, 0));
    }
}

#[test]
fn a_hit_evicts_other_idle_targets_when_scratch_needs_the_space() {
    let Ok(gpu) = crate::gpu() else { return };
    let pool = Pool::new();
    let frame = size(31, 17, 4);
    let other = size(32, 17, 4);
    for size in [frame, other] {
        pool.draw(&gpu.device, size, PathPlan::default(), |_| Ok(())).unwrap();
    }
    let original = pool.state.lock().unwrap().free[0].color.clone();
    let hit = pool.take(&gpu.device, frame, None, TARGET_BYTES - frame.estimated_bytes()).unwrap();
    assert_eq!(hit.color, original);
    assert!(pool.state.lock().unwrap().free.is_empty());
    pool.give(hit, TARGET_BYTES - frame.estimated_bytes(), true);
}

#[test]
fn reserves_the_allocated_textures_until_submission_finishes_even_on_failure() {
    let Ok(gpu) = crate::gpu() else { return };
    let pool = Pool::new();
    for samples in [1, 4] {
        let frame = Size { captures: 2, capture_size: 16, ..size(31, 17, samples) };
        for dispersed in [false, true] {
            let mut shot = exposure(vec![solid(), volume(dispersed), volume(false)]);
            shot.world.captures.push(crate::world::Capture { near: 0.1, center: [0.; 3], hides: [0; 2], reflects: true, bounce: false });
            let paths = plan(&shot);
            let bytes = paths.bytes(frame);
            pool.draw(&gpu.device, frame, paths, |targets| {
                let faces = &targets.captures.as_ref().unwrap().faces;
                let actual = |t: &Targets| t.paths.as_ref().unwrap().allocated_bytes();
                assert_eq!(actual(targets) + actual(faces), bytes);
                assert_eq!(pool.state.lock().unwrap().active_bytes, frame.estimated_bytes() + bytes);
                Ok(())
            }).unwrap();
            let state = pool.state.lock().unwrap();
            assert_eq!(state.active_bytes, 0);
            for idle in &state.free {
                assert!(idle.paths.is_none());
                assert!(idle.captures.as_ref().unwrap().faces.paths.is_none());
            }
        }
        let done = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let result: Result<()> = pool.draw(&gpu.device, frame, plan(&exposure(vec![solid(), volume(true)])), |targets| {
            let encoder = gpu.device.create_command_encoder(&Default::default());
            let signal = done.clone();
            encoder.on_submitted_work_done(move || signal.store(true, std::sync::atomic::Ordering::Release));
            targets.submitted = Some(gpu.queue.submit([encoder.finish()]));
            Err(failure("next exposure failed"))
        });
        assert!(result.is_err());
        assert!(done.load(std::sync::atomic::Ordering::Acquire));
        let state = pool.state.lock().unwrap();
        assert_eq!((state.in_flight, state.active_bytes), (0, 0));
        assert!(state.free.is_empty());
    }
}

#[test]
fn a_failed_frame_admits_a_waiting_frame() {
    let Ok(gpu) = crate::gpu() else { return };
    let pool = Pool::new();
    let frame = size(31, 17, 4);
    // Model pressure with a full reservation without allocating 256 MiB in the test.
    let active = pool.take(&gpu.device, frame, None, TARGET_BYTES).unwrap();
    std::thread::scope(|scope| {
        let (tx, rx) = std::sync::mpsc::channel();
        let pool = &pool;
        scope.spawn(move || {
            tx.send(()).unwrap();
            pool.draw(&gpu.device, frame, plan(&exposure(vec![solid(), volume(true)])), |_| Ok(())).unwrap();
            tx.send(()).unwrap();
        });
        rx.recv().unwrap();
        assert!(rx.recv_timeout(std::time::Duration::from_millis(30)).is_err());
        pool.give(active, TARGET_BYTES, false);
        let resumed = rx.recv_timeout(std::time::Duration::from_secs(5));
        // Let the worker exit even if the notification regresses.
        pool.freed.notify_all();
        resumed.unwrap();
    });
    let state = pool.state.lock().unwrap();
    assert_eq!((state.in_flight, state.active_bytes, state.free.len()), (0, 0, 1));
}
