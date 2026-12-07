#[cfg(all(
    feature = "dynamic-linking",
    any(target_os = "macos", target_os = "linux"),
    not(target_feature = "crt-static"),
))]
use fframes_dylib as _;

use fframes::{AudioMixOptions, MediaDirectory, RenderOptions, StaticMediaProvider, cli};
use film::{FilmMedia, FilmVideo};
use std::process::ExitCode;

fn main() -> ExitCode {
    let embedded = FilmMedia::prepare().expect("prepare embedded media");
    let directory = MediaDirectory::read_folder("assets").expect("read test assets");
    let assets = directory.process_media_source().expect("prepare test assets");
    let media = fframes::CombinedMediaProvider::from([&embedded as &dyn fframes::MediaProvider, &assets]);
    cli::new(
        &FilmVideo::new(&embedded, "Footage"),
        RenderOptions {
            media: Some(&media),
            audio_mix: AudioMixOptions {
                limiter: None,
                declick: false,
                ..Default::default()
            },
            ..Default::default()
        },
    )
    .run()
}
