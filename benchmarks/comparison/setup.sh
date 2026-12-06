#!/usr/bin/env bash
# Run from the repository root. Use a new workspace outside the repository.
set -euo pipefail
work=${1:?directory for the render benchmark}
case=${2:-graphics}
case "$case" in
  graphics | orbit) brief=dialogue ;;
  footage) brief=footage ;;
  *) echo "Unknown case: $case" >&2; exit 1 ;;
esac
here="$PWD/benchmarks/comparison"
mkdir "$work"
work=$(cd "$work" && pwd -P)

# Reuse the agent pilot's versioned installers. Only the footage case uses its media fixture.
for tool in corte fframes hyperframes remotion; do
  FFRAMES_BACKEND= benchmarks/agents/setup.sh "$tool" "$brief" "$work/$tool"
done

case "$case" in
  graphics)
    cp "$here/GraphicsFilm.ts" "$here/graphics.ts" "$work/corte/"
    cp "$here/fframes.rs" "$work/fframes/src/lib.rs"
    cp "$here/index.html" "$work/hyperframes/"
    bun build "$here/graphics.ts" --target browser --outdir "$work/hyperframes"
    cp "$here/remotion.mjs" "$here/graphics.ts" "$work/remotion/"
    ;;
  footage)
    cp "$here/FootageFilm.ts" "$work/corte/"
    cp "$here/fframes-footage.rs" "$work/fframes/src/lib.rs"
    # Keep the scaffold's platform renderer, and give it a runtime provider for the MP4.
    main="$work/fframes/src/main.rs"
    grep -Fq 'let media = FilmMedia::prepare().expect("media");' "$main"
    grep -Fq 'media: Some(&media)' "$main"
    perl -i -pe '
      s@let media = FilmMedia::prepare\(\)\.expect\("media"\);@$&
    let directory = fframes::MediaDirectory::read_folder("assets").expect("assets");
    let assets = directory.process_media_source().expect("media assets");
    let providers = fframes::CombinedMediaProvider::from([&media as &dyn fframes::MediaProvider, &assets]);@;
      s@media: Some\(&media\)@media: Some(&providers)@;
    ' "$main"
    cp "$here/footage.html" "$work/hyperframes/index.html"
    cp "$here/remotion-footage.mjs" "$work/remotion/"
    ;;
  orbit)
    space="$PWD/packages/space-darwin-arm64"
    if [ ! -f "$space/corte_space.node" ]; then
      bun run build:space
    fi
    native="$work/corte/node_modules/corte-space-darwin-arm64"
    if [ ! -e "$native" ]; then
      ln -s "$space" "$native"
    fi
    cp "$here/OrbitFilm.ts" "$here/orbit.ts" "$work/corte/"
    cp "$here/fframes-orbit.rs" "$work/fframes/src/lib.rs"
    (cd "$work/fframes" && cargo add 'fframes@=1.4.2' --features 3d,wgpu && cargo build --locked --release)
    cp "$here/orbit.html" "$work/hyperframes/index.html"
    cp "$here/orbit-browser.mjs" "$here/orbit.ts" "$work/hyperframes/"
    (cd "$work/hyperframes" && npm install --no-audit --no-fund --save-exact three@0.180.0 &&
      bun build orbit-browser.mjs --target browser --outfile orbit-browser.js)
    cp "$here/remotion-orbit.mjs" "$here/orbit.ts" "$work/remotion/"
    (cd "$work/remotion" && npm install --no-audit --no-fund --save-exact \
      three@0.180.0 @react-three/fiber@9.4.0 @remotion/three@4.0.548)
    ;;
esac
