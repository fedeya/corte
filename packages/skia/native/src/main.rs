use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use video_skia::{Assets, Rasterizer};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    width: i32,
    height: i32,
    frames: usize,
    warmup: usize,
    font_path: PathBuf,
    font_family: String,
    image_paths: Vec<PathBuf>,
    samples: Vec<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    frames: usize,
    total_ms: f64,
    stages: Stages,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Stages {
    parse_ms: f64,
    draw_readback_ms: f64,
}

fn read_frame(directory: &Path, index: usize) -> Result<String> {
    let path = directory.join(format!("frame-{index:03}.svg"));
    fs::read_to_string(&path).with_context(|| format!("could not read {}", path.display()))
}

fn main() -> Result<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    let [backend, directory, remaining @ ..] = args.as_slice() else {
        bail!(
            "usage: video-skia-benchmark <skia-cpu|skia-metal> <fixture-directory> [sample-directory]"
        );
    };
    ensure!(
        remaining.len() <= 1,
        "expected at most one sample directory"
    );
    let samples = remaining.first().map(Path::new);
    let directory = Path::new(directory);
    let manifest: Manifest =
        serde_json::from_reader(fs::File::open(directory.join("manifest.json"))?)?;
    ensure!(
        manifest.frames > 0 && manifest.warmup <= manifest.frames,
        "invalid frame count"
    );
    ensure!(
        manifest
            .samples
            .iter()
            .all(|&index| index < manifest.frames),
        "sample outside the fixture"
    );
    let mut assets = Assets::new(vec![fs::read(manifest.font_path)?], manifest.font_family)?;
    // The fixtures embed their images as data URIs, so those are the hrefs to preload them by.
    for path in manifest.image_paths {
        let bytes = fs::read(&path)?;
        let href = format!("data:image/png;base64,{}", STANDARD.encode(&bytes));
        assets
            .add_image(href, &bytes)
            .with_context(|| format!("could not preload {}", path.display()))?;
    }
    let mut renderer = match backend.as_str() {
        "skia-cpu" => Rasterizer::cpu(manifest.width, manifest.height)?,
        #[cfg(target_os = "macos")]
        "skia-metal" => Rasterizer::metal(manifest.width, manifest.height)?,
        _ => bail!("unknown backend {backend}"),
    };
    let mut pixels = vec![0; renderer.frame_bytes()];
    let mut draw_frame = |index, pixels: &mut [u8]| -> Result<(Duration, Duration)> {
        let svg = read_frame(directory, index)?;
        let start = Instant::now();
        let tree = assets
            .parse(&svg)
            .with_context(|| format!("could not parse frame {index}"))?;
        let parse = start.elapsed();
        let start = Instant::now();
        renderer
            .draw(&tree, pixels, Some(video_skia::Color::BLACK))
            .with_context(|| format!("could not rasterize frame {index}"))?;
        Ok((parse, start.elapsed()))
    };
    for index in 0..manifest.warmup {
        draw_frame(index, &mut pixels)?;
    }
    let mut parse = Duration::ZERO;
    let mut draw = Duration::ZERO;
    for index in 0..manifest.frames {
        let (parsed, drawn) = draw_frame(index, &mut pixels)?;
        parse += parsed;
        draw += drawn;
        if let Some(samples) = samples
            && manifest.samples.contains(&index)
        {
            fs::write(samples.join(format!("frame-{index:03}.rgba")), &pixels)?;
        }
    }
    if let Some(samples) = samples {
        for &index in manifest.samples.iter().rev() {
            let reference = fs::read(samples.join(format!("frame-{index:03}.rgba")))?;
            draw_frame(index, &mut pixels)?;
            ensure!(pixels == reference, "seek changed pixels at frame {index}");
        }
    }
    let report = Report {
        frames: manifest.frames,
        total_ms: (parse + draw).as_secs_f64() * 1000.0,
        stages: Stages {
            parse_ms: parse.as_secs_f64() * 1000.0,
            draw_readback_ms: draw.as_secs_f64() * 1000.0,
        },
    };
    println!("{}", serde_json::to_string(&report)?);
    Ok(())
}
