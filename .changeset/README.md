# Releasing corte

Add a patch changeset for a user-facing change. For a planned minor release the maintainer
also adds one minor changeset summarizing the release and linking to the migration guide.
Changesets updates `corte-video` and every platform package together. Internal workspaces
under `@corte/*` stay private.

1. Merge the changes for the release. Check the **Version packages** PR for the intended
   version, changelog and matching native builds. Approve CI and Natives if GitHub requests it.
2. Merge that PR. Release drafts a GitHub release at the version commit. Review the notes
   and complete the first-time setup below for any new package names.
3. Publishing the draft tags that commit and starts the npm publication. The workflow
   checks the tag, builds the native packages and publishes them before `corte-video`.
   A rerun skips versions already on npm.

## First publication of a platform package

[npm requires the package to exist](https://docs.npmjs.com/cli/v11/commands/npm-trust/)
before accepting a trusted publisher. The six `corte-native-*` names in 0.2.0 are new.
A maintainer with npm write access and two-factor authentication does this once, shortly
before publishing the draft. Use npm 11.15 or later and log in with `npm login`.

Use a clean checkout of the draft's commit. Download the matching **Natives** artifacts
from the reviewed Version packages PR into `packages/natives`, keeping the
`native-<platform>` directories. Verify the run and its source before using its binaries.
Run `bun install --frozen-lockfile`, `bun run build` and `bun scripts/pack-check.ts --natives`.

For each **new** name, publish a prerelease from a temporary copy so the release version
stays available for GitHub Actions. This example uses the Linux x64 package.

```sh
(
  set -eu
  staging=$(mktemp -d)
  cp -R packages/natives/native-linux-x64-gnu/. "$staging/"
  cd "$staging"
  npm version "$(node -p 'require("./package.json").version')-rc.0" --no-git-tag-version --ignore-scripts
  npm pack --dry-run
  npm publish --access public --tag next
  npm trust github --repo fedeya/corte --file release.yml --env npm --allow-publish
)
```

Check each configuration with `npm trust list <package>`. A new configuration needs its
[first successful workflow publication within two days](https://docs.npmjs.com/trusted-publishers/).
