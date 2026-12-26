//! Read the real draw buffers back only here. Geometry checks catch cracks and
//! reversed or degenerate faces even when a camera cannot see them.
use super::*;
use std::collections::HashMap;

fn read<T: bytemuck::Pod>(gpu: &Gpu, source: &Buffer, mut encoder: wgpu::CommandEncoder) -> Vec<T> {
    let out = buffer(&gpu.device, "read geometry", source.size(), Usage::MAP_READ | Usage::COPY_DST);
    encoder.copy_buffer_to_buffer(source, 0, &out, 0, source.size());
    let submitted = gpu.queue.submit([encoder.finish()]);
    let slice = out.slice(..);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |result| tx.send(result).unwrap());
    gpu.device
        .poll(wgpu::PollType::Wait {
            submission_index: Some(submitted),
            timeout: None,
        })
        .unwrap();
    rx.recv().unwrap().unwrap();
    bytemuck::cast_slice(&slice.get_mapped_range().unwrap()).to_vec()
}

type Vertex = [f32; VERTEX_FLOATS];
fn surface(gpu: &Gpu, cells: [u32; 3], values: Vec<f32>) -> (Vec<Vertex>, Vec<[u32; 3]>) {
    let mut columns = Columns::default();
    columns.update(gpu, &[values.into()], &[]).unwrap();
    let field = Isosurface {
        template: 0,
        column: 0,
        cells,
        low: [-2., -1., -1.5],
        high: [2., 1., 1.5],
        centers: false,
        level: 0.,
        above: false,
    };
    let empty = || buffer(&gpu.device, "empty", 4, Usage::STORAGE);
    let template = Mesh {
        geometry: None,
        cuts: crate::store::Cuts::Never,
        vertices: empty(),
        indices: empty(),
        count: 0,
        surface: crate::store::cloud_group(gpu, gpu.no_points.as_entire_binding()),
    };
    let command = || gpu.device.create_command_encoder(&Default::default());
    let mut encoder = command();
    let meshes = extract(gpu, &[field], &columns, &[template], &mut encoder).unwrap();
    let mesh = &meshes[0];
    assert!(mesh.count > 0);
    (read(gpu, &mesh.vertices, encoder), read(gpu, &mesh.indices, command()))
}

fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn closed_sphere(gpu: &Gpu, n: u32) -> f32 {
    let mut values = Vec::new();
    for z in 0..=n {
        for y in 0..=n {
            for x in 0..=n {
                let p = [
                    (x as f32 / n as f32 - 0.5) * 4.,
                    (y as f32 / n as f32 - 0.5) * 2.,
                    (z as f32 / n as f32 - 0.5) * 3.,
                ];
                values.push(dot(p, p) - 0.75 * 0.75);
            }
        }
    }
    let (vertices, faces) = surface(gpu, [n + 1; 3], values);
    let pos = |i: u32| {
        let v = vertices[i as usize];
        [v[0], v[1], v[2]]
    };
    for v in &vertices {
        let p = [v[0], v[1], v[2]];
        let normal = [v[4], v[5], v[6]];
        assert!(v.iter().all(|x| x.is_finite()));
        assert!(dot(normal, p) > 0.999 * dot(p, p).sqrt(), "normal {normal:?} at {p:?}");
    }
    let mut edges = HashMap::new();
    let mut volume = 0.;
    for [i, j, k] in faces {
        for (a, b) in [(i, j), (j, k), (k, i)] {
            assert_ne!(a, b);
            *edges.entry((a, b)).or_insert(0) += 1;
        }
        let (a, b, c) = (pos(i), pos(j), pos(k));
        let six = dot(a, [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]]);
        assert!(six > 0., "flipped or collapsed face: {a:?} {b:?} {c:?}");
        volume += six / 6.;
    }
    for (&(a, b), &count) in &edges {
        assert_eq!(count, 1);
        assert_eq!(edges.get(&(b, a)), Some(&1));
    }
    volume
}

#[test]
fn shared_edges_outward_normals_and_volume_convergence_on_anisotropic_grids() {
    let Ok(gpu) = crate::gpu() else { return };
    let coarse = closed_sphere(gpu, 16);
    let fine = closed_sphere(gpu, 32);
    let exact = 4. * std::f32::consts::PI * 0.75f32.powi(3) / 3.;
    assert!(coarse < fine && fine < exact && fine > 0.98 * exact, "{coarse} {fine} {exact}");
}

#[test]
fn both_cells_choose_the_same_diagonal_on_a_saddle() {
    let Ok(gpu) = crate::gpu() else { return };
    let values = vec![1., -1., 1., 1., 1., 1., 1., 1., 1., 1., -1., 1.];
    let (v, faces) = surface(gpu, [3, 2, 2], values.clone());
    assert_eq!((v.clone(), faces.clone()), surface(gpu, [3, 2, 2], values));
    let mut seam = Vec::new();
    for [i, j, k] in faces {
        for (a, b) in [(i, j), (j, k), (k, i)] {
            if v[a as usize][0] == 0. && v[b as usize][0] == 0. {
                seam.push((a, b));
            }
        }
    }
    assert_eq!(seam.len(), 4);
    for &(a, b) in &seam {
        assert!(seam.contains(&(b, a)));
    }
}

// The two Gaussian lobes from #707. Use the mesh's actual index graph rather than
// inferring connectivity from a pixel at the midpoint.
#[test]
fn a_neck_closes_and_reopens_without_changing_the_earlier_mesh() {
    let Ok(gpu) = crate::gpu() else { return };
    let cut = |distance: f32| {
        let mut samples = Vec::new();
        for z in -15..=15 {
            for y in -10..=10 {
                for x in -20..=20 {
                    let contribution = |center: f32| {
                        let r2 = (x as f32 * 5. - center).powi(2) + ((y * y + z * z) * 25) as f32;
                        (-r2 / 800.).exp()
                    };
                    samples.push(0.6 - contribution(distance / 2.) - contribution(-distance / 2.));
                }
            }
        }
        surface(gpu, [41, 21, 31], samples)
    };
    let components = |(vertices, triangles): &(Vec<Vertex>, Vec<[u32; 3]>)| {
        let mut connected = vec![Vec::new(); vertices.len()];
        for &[a, b, c] in triangles {
            for (i, j) in [(a, b), (b, c), (c, a)] {
                connected[i as usize].push(j as usize);
                connected[j as usize].push(i as usize);
            }
        }
        let mut seen = vec![false; vertices.len()];
        let mut count = 0;
        for i in 0..vertices.len() {
            if seen[i] {
                continue;
            }
            count += 1;
            let mut stack = vec![i];
            while let Some(j) = stack.pop() {
                if !seen[j] {
                    seen[j] = true;
                    stack.extend(&connected[j]);
                }
            }
        }
        count
    };
    let joined = cut(50.);
    assert_eq!(components(&joined), 1);
    assert_eq!(components(&cut(80.)), 2);
    assert_eq!(joined, cut(50.));
}
