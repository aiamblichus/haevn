# Release Process & Versioning Guide

This document describes how versioning and releases work for HAEVN: the Chrome extension and the `haevn` command-line tool (`@haevn/cli`).

## Release Strategy

HAEVN follows [Semantic Versioning](https://semver.org/) (SemVer). A release is a git tag; GitHub Actions builds it.

### Version Format: `MAJOR.MINOR.PATCH`

- **MAJOR**: Breaking changes (e.g., manifest version changes, data format changes)
- **MINOR**: New features, new platform support (e.g., adding Grok integration)
- **PATCH**: Bug fixes, minor improvements (e.g., fixing sync issues)

The extension and the CLI are released at the same version number, so a user can be told to "use the same release" for both. `haevn backup` and `haevn restore` also check that the CLI and the extension speak the same backup protocol, and refuse to run when they do not.

### Distribution Channels

1. **GitHub Releases** (primary): the workflow attaches `haevn-extension-vX.Y.Z.zip` to each release. This is how users install the extension today.
2. **npm**: `@haevn/cli`, published by its own workflow from a `cli-vX.Y.Z` tag.
3. **Chrome Web Store** (future): HAEVN is not listed. A listing would be uploaded by hand from a tested release ZIP.

---

## The release notes: CHANGELOG.md

A person writes `CHANGELOG.md`. Nothing generates it and nothing commits back to `main` after a release.

- Merges whose changes users should read carry a `Changelog:` trailer (see the commit format). Before a release, fold those lines into the `## [Unreleased]` section of `CHANGELOG.md`, grouped as Added, Changed and Fixed.
- **In the version-bump commit, rename `## [Unreleased]` to `## [vX.Y.Z] - YYYY-MM-DD`.** You may add a fresh, empty `## [Unreleased]` above it for the next cycle.
- The release notes of the GitHub Release are that `## [vX.Y.Z]` section and nothing else: the lines from its heading to the next `## [`. `scripts/release-notes.sh vX.Y.Z CHANGELOG.md` prints them, and exits 1 when the section is missing or empty. Run it before you tag.

---

## How to Create a Release

Work on `main`, up to date with `upstream/main` (the only remote is `upstream`). Run `pnpm test` and `pnpm run build` first.

### Option 1: Quick Release (extension only)

Rename `[Unreleased]` in `CHANGELOG.md` to `[vX.Y.Z] - date` for the version the helper will produce, leave the edit uncommitted, then run:

```bash
pnpm run release:patch   # 1.0.0 -> 1.0.1, bug fixes
pnpm run release:minor   # 1.0.0 -> 1.1.0, new features
pnpm run release:major   # 1.0.0 -> 2.0.0, breaking changes
```

The helper bumps `package.json` and `src/manifest.json`, asks for confirmation, refuses to go on if `CHANGELOG.md` has no `[vX.Y.Z]` section (it undoes the bump), then commits `package.json`, `pnpm-lock.yaml`, `src/manifest.json` and `CHANGELOG.md` as one commit, creates the annotated tag `vX.Y.Z`, and offers to push `main` and the tag to `upstream`.

### Option 2: Manual Release

For more control, and for a release of the extension and the CLI together:

```bash
# 1. Bump the version: extension + manifest + CLI package together
pnpm run version:all:minor      # or :patch, :major
#    (the extension alone: pnpm run version:minor)

# 2. Rename [Unreleased] to [vX.Y.Z] - date in CHANGELOG.md, and check it
scripts/release-notes.sh vX.Y.Z CHANGELOG.md

# 3. Review, then commit the bump and the changelog together
git diff
git add package.json pnpm-lock.yaml src/manifest.json cli/package.json cli/pnpm-lock.yaml CHANGELOG.md
git commit -m "chore(repo): release vX.Y.Z" -m "Refs: none (release)"

# 4. Tag (the extension's tag, and the CLI's when the CLI is released too)
git tag -a vX.Y.Z -m "Release version X.Y.Z"
git tag -a cli-vX.Y.Z -m "CLI release X.Y.Z"

# 5. Push the commit and the tags to the only remote
git push upstream main
git push upstream vX.Y.Z cli-vX.Y.Z
```

`pnpm run release:all` is an interactive version of this for both packages (it bumps, commits and tags, and offers to push). It does not stage or check `CHANGELOG.md`: commit the renamed changelog on its own first, then run it. Otherwise the tagged commit has no `[vX.Y.Z]` section and the Release workflow stops at its first step.

### Option 3: Manual Trigger via GitHub UI

1. Go to **Actions** → **Release** workflow
2. Click **Run workflow**, choose the branch (the ref to build) and enter the version number (e.g., `1.0.1`)
3. Click **Run workflow**

The same checks apply: the version must equal `package.json` and `src/manifest.json` on the branch you chose, and `CHANGELOG.md` there must have the `[vX.Y.Z]` section.

---

## Publish the CLI to npm (`@haevn/cli`)

The tag `cli-vX.Y.Z` runs `.github/workflows/publish-cli.yml`. Its version must equal `version` in `cli/package.json` at the tagged commit, or the workflow stops. `pnpm run version:all:*` bumps that file together with the extension's; `pnpm run cli:version:patch|minor|major` bumps it alone.

```bash
# CLI alone: bump cli/package.json, commit, tag cli-vX.Y.Z, and (after asking) push
pnpm run cli:release:patch      # or :minor, :major

# or by hand, from the commit that holds the bump
git tag -a cli-vX.Y.Z -m "CLI release X.Y.Z"
git push upstream cli-vX.Y.Z
```

How the workflow signs in to npm:

- **npm trusted publishing (OIDC)** is the route. The package's settings on npmjs.com name the workflow `publish-cli.yml` and the GitHub environment `prod`, and no secret is stored. It needs npm 11.5.1 or later, which the workflow installs.
- **Fallback**: the `NPM_TOKEN` secret of the GitHub **environment** `prod` (an environment secret, not a repository secret). A token expires, so this route needs renewing; the trusted route does not.
- The job runs in the `prod` environment, which only allows deployments from branches it names. A tag run therefore needs a deployment **tag** rule `cli-v*` on `prod` (Settings → Environments → prod).

Before it publishes, the workflow builds the CLI, packs the tarball, installs it into an empty prefix and requires `haevn --version` to print the version being released. A manual run (Actions → Publish CLI → Run workflow) can be a dry run, which does everything except the upload.

Scoped npm packages default to private; this package is configured with `publishConfig.access = public`. A manual publish from a machine is also possible (`cd cli && pnpm install && pnpm run build && npm publish`), but it skips these checks.

---

## What Happens During a Release

When you push a tag such as `v1.0.1`, the Release workflow (`.github/workflows/release.yml`):

### 1. Checks the tag (before it installs or builds anything)

- The version is `X.Y.Z`.
- `package.json` and `src/manifest.json` both say that version. A tag that does not match them fails here: bump first.
- `CHANGELOG.md` has a non-empty `## [vX.Y.Z]` section. It becomes the release notes.

### 2. Builds and tests

- Installs dependencies (`pnpm install --frozen-lockfile`, for the extension and for `cli/`, whose engines the backup round-trip test runs)
- Runs the tests (`pnpm test`). There is no lint step in the workflow: run `pnpm run lint` yourself, and CI runs it on every push to `main`.
- Builds the extension (`pnpm run build`). The built `dist/manifest.json` is `src/manifest.json`, so the ZIP carries the tagged version.

### 3. Packages and releases

- Creates the ZIP `haevn-extension-vX.Y.Z.zip` from `dist/`. It has no top-level folder: unzip it into a folder and load that folder in Chrome.
- Creates the GitHub Release for the tag, on the commit that was built, with the CHANGELOG section as its notes and the ZIP attached.
- Keeps the ZIP as a workflow artifact for 90 days.

Nothing is written back to the repository: the workflow does not edit `CHANGELOG.md`, `package.json` or `src/manifest.json`, and does not push to `main`.

---

## Commit Message Guidelines

Commits use `type(scope): summary` with a `Refs:` trailer (the full rule is in the studio's commit-format skill; the shape is below). A merge that users should read about adds a `Changelog:` trailer: that sentence is what you fold into `CHANGELOG.md` at release time. Commit messages are not turned into release notes by a tool.

```
<type>(<scope>): <summary>

[optional body]

Refs: HVN-12
Changelog: [on a merge, one user-facing sentence]
```

### Types

- `feat` - new feature
- `fix` - bug fix
- `docs` - documentation changes
- `refactor` - code refactoring
- `test` - adding or updating tests
- `chore`, `build`, `ci` - maintenance

The type does not decide the version number: you choose major, minor or patch when you bump.

### Breaking Changes

A change that users must notice also goes in the changelog, under its own heading at the top of the section, and in a `BREAKING-CHANGE:` trailer on the merge.

---

## Available pnpm Scripts

### Version Management

```bash
pnpm run version:patch  # Bump the extension: package.json + src/manifest.json (1.0.0 -> 1.0.1)
pnpm run version:minor
pnpm run version:major

# Bump extension package.json + src/manifest.json + cli/package.json together
pnpm run version:all:patch
pnpm run version:all:minor
pnpm run version:all:major
```

### Release

```bash
pnpm run release:patch  # Bump, check the changelog, commit, tag and offer to push (extension)
pnpm run release:minor
pnpm run release:major
pnpm run release:all    # Interactive: the extension and the CLI, one commit, two tags
```

### Packaging

```bash
pnpm run package  # Create the ZIP locally (for testing): haevn-extension-vX.Y.Z.zip
```

### CLI Versioning & Release

```bash
pnpm run cli:version:patch   # Bump cli/package.json
pnpm run cli:version:minor
pnpm run cli:version:major

pnpm run cli:release:patch   # Bump, commit, tag cli-vX.Y.Z, and offer to push
pnpm run cli:release:minor
pnpm run cli:release:major
```

---

## Release Workflow at a Glance

```
You                                          GitHub Actions
---                                          --------------
1. Fold Changelog: lines into CHANGELOG.md
2. Bump versions (package.json, manifest,
   cli/package.json)
3. Rename [Unreleased] -> [vX.Y.Z] - date
4. One commit: the bump + CHANGELOG.md
5. Tag vX.Y.Z (and cli-vX.Y.Z)
6. git push upstream main <tags>      --->    vX.Y.Z:  check tag = versions, find the
                                                       CHANGELOG section, test, build,
                                                       ZIP, GitHub Release with the
                                                       section as its notes
                                              cli-vX.Y.Z: check tag = cli/package.json,
                                                       pack and smoke-test, npm publish
7. Open the release page: notes and ZIP
   look right; install the ZIP and the
   npm package and run them
```

Users download the ZIP from `https://github.com/aiamblichus/haevn/releases` (the newest release is at `/releases/latest`).

---

## Configuration

### GitHub Repository Setup

1. **Enable GitHub Actions**: already enabled by default
2. **Permissions**: the Release workflow has `contents: write`, which it uses to create the release. No other secret is needed (it uses `GITHUB_TOKEN`).
3. **npm publishing**: the `prod` environment, the `cli-v*` deployment tag rule, and npm's trusted-publisher entry (or its `NPM_TOKEN` fallback), as above.

### Chrome Web Store Publishing (Optional/Future)

HAEVN is not on the Chrome Web Store. To enable automatic publishing later, you'll need to:

1. **Get OAuth credentials** from Google Cloud Console
2. **Add secrets** to the GitHub repository:
   - `EXTENSION_ID`: Your extension's ID
   - `CLIENT_ID`: OAuth client ID
   - `CLIENT_SECRET`: OAuth client secret
   - `REFRESH_TOKEN`: OAuth refresh token
3. **Uncomment** the `publish-chrome-store` job in `.github/workflows/release.yml`

See [Chrome Web Store API docs](https://developer.chrome.com/docs/webstore/api/) for setup instructions.

---

## Troubleshooting

### Release workflow failed

1. Check the **Actions** tab in GitHub for error logs
2. Common issues:
   - "Tag X, package.json Y, manifest.json Z": the version was not bumped (or not committed) before the tag. Delete the tag, bump, commit, tag again.
   - "no `## [vX.Y.Z]` section with content": rename `[Unreleased]` in `CHANGELOG.md` and commit it before tagging.
   - Tests failing: fix the tests before releasing
   - Build failing: run `pnpm run build` locally to debug

To redo a release whose tag has already been pushed, delete the tag locally and on `upstream` (`git push upstream :refs/tags/vX.Y.Z`), delete the GitHub Release if one was created, fix, and tag again.

### Version mismatch

If versions get out of sync:

```bash
# Check current versions
node -p "require('./package.json').version"
node -p "require('./src/manifest.json').version"
node -p "require('./cli/package.json').version"

# Sync all three to the next version
pnpm run version:all:patch
```

### Manual package creation

To create a ZIP without releasing:

```bash
pnpm run build
pnpm run package
# Creates: haevn-extension-vX.Y.Z.zip
```

---

## Related Files

- `.github/workflows/release.yml` - the extension release workflow
- `.github/workflows/publish-cli.yml` - the CLI npm publish workflow
- `.github/workflows/ci.yml` - continuous integration
- `CHANGELOG.md` - release history, written by hand
- `scripts/release-notes.sh` - prints one version's CHANGELOG section
- `scripts/version-bump.sh`, `scripts/version-bump-all.sh`, `scripts/cli-version-bump.sh` - version bumps
- `scripts/quick-release.sh`, `scripts/cli-quick-release.sh`, `scripts/release-all.sh` - release helpers

---

## Best Practices

1. **Test before releasing**: run `pnpm test`, `pnpm run lint` and `pnpm run build` locally
2. **Write the changelog for readers**: say what a user can now do or no longer suffers, not which files changed
3. **Test the ZIP**: download the release artifact, load it unpacked and sync one chat before announcing. Test the npm package the same way (`npm install --global @haevn/cli`, then `haevn --version`)
4. **Use semantic versioning**: don't skip versions
5. **Release the CLI with the extension**: the docs tell users to use the two from the same release

---

## Resources

- [Semantic Versioning](https://semver.org/)
- [Keep a Changelog](https://keepachangelog.com/)
- [GitHub Actions Documentation](https://docs.github.com/en/actions)
- [npm trusted publishing](https://docs.npmjs.com/trusted-publishers)
- [Chrome Web Store API](https://developer.chrome.com/docs/webstore/api/)
