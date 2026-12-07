#!/usr/bin/env bash
# Makes a fresh project for one run of the pilot: the arm's tool installed at its pinned version, its
# official docs in docs/, the brief and its sounds, a ./render that logs each render, and a git
# repository whose first commit is the starting point.
#
#   benchmarks/agents/setup.sh corte dialogue /path/to/run
#
# Run it from the repository's root. Downloads, and corte's build for each revision, are cached in
# out/agent-pilot/cache.
set -euo pipefail

arm=${1:?arm: corte, fframes, hyperframes, remotion, revideo or general}
brief=${2:?brief: dialogue, beat, footage or captions}
run=${3:?the directory of the run}
case "$arm" in
  corte | fframes | hyperframes | remotion | revideo | general) ;;
  *) echo "Unknown arm: $arm" >&2; exit 1 ;;
esac
root=$(pwd)
here="$root/benchmarks/agents"
cache="$root/out/agent-pilot/cache"
mkdir -p "$cache"
[ -e "$run" ] && { echo "$run already exists: give each run a new directory" >&2; exit 1; }
mkdir -p "$(dirname "$run")"
mkdir "$run"
run=$(cd "$run" && pwd)

# The official docs each arm gets, at a pinned commit.
remotion_skills=10b5cd071dbddba63e0cf14f651a0dea529eae53
revideo_repo=b5de67a009a55aa2768a1e178b0446b2479a0b4e
fframes_version=1.4.2
fframes_repo=b33f46b0e7b656a9bf2a143e4a86ebf36f6a7306
hyperframes_repo=d0472870e7be9813b95e80baaecff6f37f725693
fetch() { # owner/repo sha → cache/repo-sha
  local target="$cache/${1#*/}-$2"
  if [ ! -d "$target" ]; then
    mkdir -p "$target"
    gh api "repos/$1/tarball/$2" | tar -xz -C "$target" --strip-components 1
  fi
  echo "$target"
}

# These repositories contain example footage. Download just the authoring docs.
fetch_docs() {
  local upstream=$1 file destination
  shift
  for file in "$@"; do
    destination="$run/docs/$file"
    mkdir -p "$(dirname "$destination")"
    curl -fsSL "$upstream/$file" -o "$destination"
  done
}

render() { # the command ./render runs, after logging it
  cat > "$run/render" <<EOF
#!/usr/bin/env bash
# Renders the film with $arm. Each call is logged for the benchmark.
cd "\$(dirname "\$0")" || exit 1
mkdir -p .bench || exit 1
echo "\$(date +%s) \$*" >> .bench/renders.log || exit 1
$1
EOF
  chmod +x "$run/render"
}

case "$arm" in
  corte)
    # The build of the checkout as it is, its docs copied from the same checkout below: keyed by its
    # commit, and by what's changed since in the sources and docs when it has uncommitted changes.
    revision=$(git -C "$root" rev-parse --short HEAD)
    changed=$( (git -C "$root" diff HEAD -- packages apps/docs; git -C "$root" ls-files --others --exclude-standard -- packages apps/docs) | shasum | cut -c1-12)
    [ -n "$(git -C "$root" status --porcelain -- packages apps/docs)" ] && revision="$revision-$changed"
    built="$cache/corte-$revision"
    tarball=$(ls "$built"/corte-*.tgz 2>/dev/null | head -1 || true)
    if [ -z "$tarball" ]; then
      mkdir -p "$built"
      (cd "$root" && bun run build >/dev/null)
      (cd "$root/packages/corte/dist" && bun pm pack --destination "$built" >/dev/null)
      tarball=$(ls "$built"/corte-*.tgz | head -1)
    fi
    cat > "$run/package.json" <<EOF
{ "name": "film", "private": true, "type": "module",
  "dependencies": { "corte": "file:$tarball", "effect": "4.2.0", "@effect/platform-bun": "4.2.0" },
  "devDependencies": { "typescript": "6.0.3", "@types/bun": "1.4.5" } }
EOF
    cat > "$run/tsconfig.json" <<'EOF'
{ "compilerOptions": { "target": "ES2022", "module": "NodeNext", "lib": ["ES2022"], "types": ["bun"], "strict": true,
  "exactOptionalPropertyTypes": true, "noUncheckedIndexedAccess": true, "allowImportingTsExtensions": true,
  "verbatimModuleSyntax": true, "noEmit": true, "skipLibCheck": true } }
EOF
    (cd "$run" && bun install >/dev/null 2>&1)
    mkdir -p "$run/docs"
    cp "$root"/apps/docs/src/content/*.md "$run/docs/"
    render 'exec bun node_modules/.bin/corte render "$@"'
    usage='./render <file> --output out/film.mp4   (runs corte render)'
    tools='The corte command (bun node_modules/.bin/corte --help) also checks, inspects, lists the timeline of and listens to a film.'
    site='none: docs/ holds its guides, and node_modules/corte its typed, documented API'
    ;;
  fframes)
    scaffold="$cache/cargo-fframes-$fframes_version"
    if [ ! -x "$scaffold/bin/cargo-fframes" ]; then
      cargo install --locked --version "$fframes_version" --root "$scaffold" cargo-fframes >&2
    fi
    options=(--dir "$run" --format landscape --fps 30 --yes)
    if [ -n "${FFRAMES_BACKEND:-}" ]; then
      options+=(--backend "$FFRAMES_BACKEND")
    fi
    PATH="$scaffold/bin:$PATH" cargo fframes new film "${options[@]}" >&2
    (cd "$run" && cargo build --release >&2)
    fetch_docs "https://raw.githubusercontent.com/dmtrKovalenko/fframes/$fframes_repo" \
      skills/fframes-video/SKILL.md \
      skills/fframes-video/references/{api,audio,captions,design,3d}.md
    render 'exec cargo run --locked --release -- render "$@"'
    usage='./render -o out/film.mp4   (builds the film if needed, then runs its render command)'
    tools='Use cargo run --locked --release -- <command> for the other commands in docs/skills/fframes-video/SKILL.md. The generated film is a scaffold; edit its source to match the brief. Put supplied media into the film using paths within this project.'
    site='https://docs.rs/fframes/1.4.2/fframes/'
    ;;
  hyperframes)
    cat > "$run/package.json" <<'EOF'
{ "name": "film", "private": true, "type": "module",
  "dependencies": { "hyperframes": "0.10.15" } }
EOF
    (
      cd "$run"
      export HYPERFRAMES_NO_TELEMETRY=1 HYPERFRAMES_NO_UPDATE_CHECK=1
      npm install --no-audit --no-fund >&2
      node_modules/.bin/hyperframes browser ensure >&2
    )
    fetch_docs "https://raw.githubusercontent.com/heygen-com/hyperframes/$hyperframes_repo" \
      docs/concepts/compositions.mdx docs/packages/cli.mdx \
      skills/hyperframes/SKILL.md skills/hyperframes/references/{captions,motion,runtimes,sound}.md \
      skills/hyperframes-cli/SKILL.md skills/hyperframes-cli/references/{lint-validate-inspect,preview-render}.md
    render 'HYPERFRAMES_NO_TELEMETRY=1 HYPERFRAMES_NO_UPDATE_CHECK=1 exec node_modules/.bin/hyperframes render "$@"'
    usage='./render --output out/film.mp4   (runs the installed HyperFrames CLI from this project)'
    tools='Create the composition in index.html. For preview and checks use node_modules/.bin/hyperframes and the guides in docs/.'
    site='https://hyperframes.heygen.com'
    ;;
  remotion)
    cat > "$run/package.json" <<'EOF'
{ "name": "film", "private": true, "type": "module",
  "dependencies": { "remotion": "4.0.548", "@remotion/cli": "4.0.548", "react": "19.3.1", "react-dom": "19.3.1" },
  "devDependencies": { "typescript": "6.0.3", "@types/react": "19.3.3" } }
EOF
    cat > "$run/tsconfig.json" <<'EOF'
{ "compilerOptions": { "target": "ES2022", "module": "ESNext", "moduleResolution": "bundler", "jsx": "react-jsx",
  "strict": true, "noEmit": true, "skipLibCheck": true } }
EOF
    (cd "$run" && npm install --no-audit --no-fund >/dev/null 2>&1 && npx remotion browser ensure >/dev/null 2>&1)
    cp -R "$(fetch remotion-dev/skills $remotion_skills)/skills" "$run/docs"
    render 'exec npx remotion render "$@"'
    usage='./render <entry point> <composition id> out/film.mp4   (runs npx remotion render)'
    tools='Remotion'"'"'s own commands are available through npx remotion.'
    site='https://www.remotion.dev/docs'
    ;;
  revideo)
    cat > "$run/package.json" <<'EOF'
{ "name": "film", "private": true, "type": "module",
  "dependencies": { "@revideo/core": "0.11.0", "@revideo/2d": "0.11.0", "@revideo/renderer": "0.11.0",
    "@revideo/vite-plugin": "0.11.0", "@revideo/ui": "0.11.0" },
  "devDependencies": { "typescript": "6.0.3", "tsx": "4.23.15" } }
EOF
    cat > "$run/tsconfig.json" <<'EOF'
{ "compilerOptions": { "target": "ES2022", "module": "ESNext", "moduleResolution": "bundler", "jsx": "react-jsx",
  "jsxImportSource": "@revideo/2d/lib", "strict": true, "noEmit": true, "skipLibCheck": true } }
EOF
    (cd "$run" && DISABLE_TELEMETRY=true npm install --no-audit --no-fund >/dev/null 2>&1)
    # A first render optimizes Vite's dependencies, and fails while it does: done here, it isn't the run's.
    mkdir -p "$run/warm/scenes"
    cat > "$run/warm/scenes/main.tsx" <<'EOF'
import { Rect, makeScene2D } from "@revideo/2d"
import { waitFor } from "@revideo/core"
export default makeScene2D("main", function* (view) {
  view.add(<Rect width={64} height={36} fill="#000000" />)
  yield* waitFor(0.1)
})
EOF
    cat > "$run/warm/project.ts" <<'EOF'
import { makeProject } from "@revideo/core"
import main from "./scenes/main?scene"
export default makeProject({ scenes: [main] })
EOF
    cat > "$run/warm/render.ts" <<'EOF'
import { renderVideo } from "@revideo/renderer"
await renderVideo({ projectFile: "./warm/project.ts", settings: { outFile: "warm.mp4", outDir: "warm/output" } })
EOF
    (cd "$run" && for _ in 1 2; do DISABLE_TELEMETRY=true npx tsx warm/render.ts >/dev/null 2>&1 && break; done) || true
    rm -rf "$run/warm"
    cp -R "$(fetch midrender/revideo $revideo_repo)/packages/docs/src/content" "$run/docs"
    render 'DISABLE_TELEMETRY=true exec npx tsx "$@"'
    usage='./render <script>   (runs a script of yours with tsx, such as one that calls renderVideo from @revideo/renderer)'
    tools='Revideo'"'"'s packages are in node_modules/@revideo.'
    site='https://docs.re.video'
    ;;
  general)
    mkdir -p "$run/docs"
    cat > "$run/docs/tools.md" <<'EOF'
# General-purpose tools

Use the available shell, runtimes, browser primitives such as Canvas or SVG, and FFmpeg/ffprobe.
You can write scripts or helpers from scratch. Do not use a video composition framework, prebuilt
timeline library, or video-authoring skill. Keep the source and its assets in this project.
EOF
    render 'exec bash "$@"'
    usage='./render film.sh   (runs the Bash entry point you author, which writes out/film.mp4)'
    tools='The constraints for this arm are in docs/tools.md.'
    site='none: use the available local general-purpose tools'
    ;;
esac

mkdir "$run/out" "$run/.bench"
if [ "$brief" = captions ]; then
  python3 "$here/caption_mix.py" assets initial "$run/assets"
else
  bun "$here/fixtures.ts" "$brief" initial "$run/assets" >/dev/null
fi
cp "$here/briefs/$brief.md" "$run/BRIEF.md"

cat > "$run/README.md" <<EOF
# The project

- BRIEF.md: what to make. assets/: the files it supplies.
- docs/: the documentation for this arm.
- Render with: $usage
- $tools ffmpeg and ffprobe are installed.
- The tool's official website: $site
EOF
printf '\nnode_modules/\nout/\n.bench/\n!/assets/*.wav\n!/assets/*.mp4\n' >> "$run/.gitignore"
(cd "$run" && git init -q && git add -A && git -c user.name=pilot -c user.email=pilot@localhost commit -qm "start")
echo "$run"
