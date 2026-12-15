# Releasing corte

Add a patch changeset for a user-facing change. For a planned minor release the maintainer
also adds one minor changeset summarizing the release and linking to the migration guide.
Changesets updates `corte-video` and every platform package together. Internal workspaces
under `@corte/*` stay private.

1. Merge the changes for the release. Check the **Version packages** PR for the intended
   version and matching native builds. Edit the changelog as described below before merging.
   Approve CI and Natives if GitHub requests it.
2. Merge that PR. Release drafts a GitHub release at the version commit. Review the notes
   and complete the first-time setup below for any new package names.
3. Publishing the draft tags that commit and starts the npm publication. The workflow
   checks the tag, builds the native packages and waits for npm to list all six versions
   before submitting `corte-video`. Each batch allows 20 minutes of waiting for
   [npm's scans](https://github.blog/changelog/2026-07-28-npm-publish-time-malware-scanning-and-dual-use-metadata/).
   If a version is still unavailable, check its status before rerunning the workflow.
   A rerun skips versions already listed on npm.

## Writing release notes

Use [0.2.0](../packages/corte/CHANGELOG.md#020) as a model for a large release. Once the
version PR includes the last change, edit the new section of `packages/corte/CHANGELOG.md`
on that branch. Changesets regenerates it whenever `main` advances.

- Open with one concrete example of what a film can do. Flag breaking changes and link
  the migration guide near the top.
- Group the highlights by what authors do. Show the old and new calls side by side
  and include the commands to upgrade an existing project.
- Link the comparison between tags for the full diff. Keep the detailed entries in
  a separate file if they contain guidance the migration guide doesn't cover.

Keep `## <version>` as the heading and use `###` for sections inside it. The release workflow
copies that entry into the GitHub draft. Check the preview before publishing.

## First publication of a platform package

[npm requires the package to exist](https://docs.npmjs.com/cli/v11/commands/npm-trust/)
before accepting a trusted publisher. The six `corte-native-*` packages for 0.2.0
are already registered at `0.2.0-rc.0`. Check `npm trust list <package>` before
publishing the draft. Only follow the steps below for a new name.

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
