fn main() {
    napi_build::setup();

    // Use the platform's headers to describe libav's ABI, but never link it into the
    // addon. A static FFmpeg install (or no FFmpeg) must still be able to open corte.
    println!("cargo:rustc-check-cfg=cfg(libav)");
    println!("cargo:rerun-if-changed=src/av.c");
    if !matches!(
        std::env::var("CARGO_CFG_TARGET_OS").as_deref(),
        Ok("macos" | "linux")
    ) {
        return;
    }
    let mut build = cc::Build::new();
    for (lib, version) in [
        ("libavformat", "59"),
        ("libavcodec", "59"),
        ("libavutil", "57"),
    ] {
        let Ok(found) = pkg_config::Config::new()
            .cargo_metadata(false)
            .atleast_version(version)
            .probe(lib)
        else {
            println!(
                "cargo:warning={lib} headers unavailable, MP4 pieces will use the FFmpeg executable"
            );
            return;
        };
        build.includes(found.include_paths);
    }
    build.file("src/av.c").compile("corte_av");
    println!("cargo:rustc-cfg=libav");
}
