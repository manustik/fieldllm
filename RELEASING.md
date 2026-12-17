# Releasing fieldllm

Releases are **manual, maintainer-only actions** from a clean, reviewed `main`. There is no auto-publish workflow and no npm token in CI.

## Preconditions

- [ ] You are the maintainer (`@manustik`) and your npm account has 2FA for writes (`auth-and-writes`).
- [ ] `main` is green: CI `check` passed on the latest commit and the Pages deploy succeeded.
- [ ] Your working tree is clean and equal to `origin/main`:

  ```bash
  git checkout main
  git pull --ff-only
  git status --short   # must be empty
  pnpm install --frozen-lockfile
  pnpm build
  pnpm verify:publish-safety
  pnpm test
  pnpm validate:data
  pnpm validate:examples
  ```

- [ ] `CHANGELOG.md` has an entry for the version and the package versions are correct in `packages/*/package.json`.
- [ ] `fieldllm-core` is published before a new `fieldllm` that depends on a new core version.

## 1. Publish to npm (in order: core, then CLI)

Pack first so the tarball can be inspected. `pnpm pack` rewrites `workspace:*` to the exact version.

```bash
mkdir -p /tmp/fieldllm-release
pnpm --filter fieldllm-core pack --pack-destination /tmp/fieldllm-release
pnpm --filter fieldllm pack --pack-destination /tmp/fieldllm-release
```

- [ ] Inspect the tarballs (`tar -tzf ...`) and confirm they contain only `package/dist/**`, `package/README.md`, `package/LICENSE`, `package/package.json`, and that the CLI `package.json` pins `fieldllm-core` to the published version. No install scripts, no unexpected files.
- [ ] Publish with npm 2FA. Using an interactive terminal is recommended so npm can open the browser 2FA prompt; alternatively obtain a one-time web OTP and pass `--otp` to `npm publish`, never logging or storing it:

  ```bash
  npm publish /tmp/fieldllm-release/fieldllm-core-<version>.tgz --access public
  npm publish /tmp/fieldllm-release/fieldllm-<version>.tgz --access public
  ```

  New package names are accepted asynchronously (HTTP 202): a `0.0.0-stage` placeholder can appear for about a minute before the real version lands in `latest`. Do not re-run the publish because of the placeholder.

- [ ] Verify the registry and a clean install **outside** the repository:

  ```bash
  npm view fieldllm-core version --prefer-online
  npm view fieldllm version --prefer-online
  mkdir -p /tmp/fieldllm-smoke && cd /tmp/fieldllm-smoke && npm init -y
  npm install fieldllm@<version> --no-audit --no-fund
  ./node_modules/.bin/fieldllm --version
  ./node_modules/.bin/fieldllm detect
  ```

  If the registry/CDN still serves the previous packument, wait a couple of minutes or `npm cache clean --force`; do not publish again with the same version.

- [ ] Remove the temporary tarballs.
- [ ] Log out when finished: `npm logout --registry https://registry.npmjs.org/` (and delete `~/.npmrc` if it only held the npm token).

## 2. GitHub release and tag

- [ ] Create the tag and release at the exact release commit on `main`:

  ```bash
  gh release create v<version> --target "$(git rev-parse main)" --title "fieldllm v<version>" --notes-file <notes.md>
  ```

- [ ] Notes include: highlights, install command, links to the live site and methodology, known limitations, and full changelog link.
- [ ] Confirm the Pages site shows the same data and methodology as the release.

## 3. After release

- [ ] Update any launch kit or pinned links if the version changed.
- [ ] Keep branch protection and pinned-action settings enabled.
- [ ] If a security issue is fixed, publish a GitHub Security Advisory and credit the reporter.
