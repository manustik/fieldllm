# Security policy

fieldllm is a small open-source project that publishes CLI packages to npm and a static site to GitHub Pages. We take supply-chain and repository security seriously, especially because contributions are welcome from anyone.

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

Use GitHub's private vulnerability reporting: go to the **Security** tab of [manustik/fieldllm](https://github.com/manustik/fieldllm/security) and click **Report a vulnerability**, or open [a new private advisory](https://github.com/manustik/fieldllm/security/advisories/new).

Include what you found, how to reproduce it, affected versions/commits, and impact. We aim to acknowledge reports within 5 working days and to agree on a disclosure timeline with you (usually up to 90 days). Credit is given in the advisory and release notes unless you prefer to stay anonymous.

## Supported versions

| Version | Supported |
| --- | --- |
| `fieldllm` 0.2.x (latest) | Yes |
| `fieldllm-core` 0.1.x (latest) | Yes |
| Older versions | Best effort only |

## What is in scope

- The `fieldllm` CLI and `fieldllm-core` packages (source, build and published npm tarballs)
- GitHub Actions workflows and repository settings
- The dataset pipeline, validation and the static site
- Anything that could let an outside contributor inject code into a published package, modify `main`, or leak credentials

Out of scope: vulnerabilities in third-party local runtimes or model weights, denial of service from running a huge model on your own machine, and issues that require the maintainer's own credentials.

## How the repository and releases are protected

### Repository governance

- `main` is protected: changes must go through a pull request with **1 approving review from the code owner** (`@manustik`, see [`.github/CODEOWNERS`](.github/CODEOWNERS)), green required CI status `check`, an up-to-date branch, resolved review conversations and approval of the most recent push.
- Force pushes, branch deletion, merge commits and rebase merges are disabled; only **squash merge** is allowed, and head branches are deleted automatically.
- Only the maintainer has write access. Anyone else contributes from a fork. Administrators (the single maintainer) keep the ability to bypass rules for their own maintenance PRs; if a second maintainer is ever added, admin bypass should be disabled so every change needs a second pair of eyes.
- GitHub Discussions is the place for questions and ideas; issues are welcome for bugs and feature requests.

### GitHub Actions

- Default workflow permissions are **read-only**; Actions cannot create or approve pull requests.
- Every workflow declares its own least-privilege `permissions`, and only the Pages deploy job gets `pages: write` and `id-token: write`.
- Every action used by workflows is pinned to a full commit SHA, and workflow changes are reviewed through CODEOWNERS. The repository-wide "require SHA pinning" enforcement toggle is kept off because GitHub's official Pages actions internally reference nested actions by tag, which that toggle blocks at deploy time.
- PR code workflows triggered from forks require maintainer approval and never receive repository secrets. CI runs only build, tests, validation and the publish-safety guard. No workflow checks out or executes pull request code in a privileged context, and none uses `pull_request_target`.
- A **base-branch security guard** (`security-guard.yml`, required status check `security-guard`) runs with `workflow_run` from the protected default branch after `CI` finishes on a pull request, so a PR cannot change the guard for itself. It never checks out or executes pull request code, has no third-party actions and no repository secrets; it uses the API with read-only permissions (plus `checks: write` only to publish its own `security-guard` check run on the PR head commit). It reads the PR's changed file list and labels and fails the `security-guard` check if the PR touches `.github/**`, `scripts/**`, root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `SECURITY.md`, `RELEASING.md` or a package `package.json`/`tsconfig.json` until the maintainer has reviewed those changes and added the `security-approved` label. External contributors cannot add labels. After adding the label, the maintainer re-runs the `Security guard` workflow (Actions → Security guard → **Re-run all jobs**, or `gh run rerun <run-id>`) to publish the passing check.
- No workflow publishes to npm. Releases are published manually by the maintainer with npm 2FA; there is no `NPM_TOKEN` in CI.
- Dependabot alerts, automated security fixes and weekly Dependabot PRs for npm and GitHub Actions are enabled, and those PRs need the same review and checks as any other change.
- Secret scanning, push protection and private vulnerability reporting are enabled.

### Limits of in-repo CI and why there is no "auto-restore" workflow

Workflows live in this repository, so a pull request can propose changes to them. External contributors cannot merge or push to `main`, fork PR workflows need the maintainer's approval to run, `CODEOWNERS` requires the maintainer's approval on `.github/**`, and the required `security-guard` check runs from the base branch via `workflow_run` and requires the `security-approved` label for CI/security/publishing files. That makes CI tampering an explicit, reviewed maintainer decision rather than a silent bypass.

A workflow that "restores" critical files inside this same repository would not be a real security boundary: anyone able to merge workflow or config changes could also alter or disable the restore workflow first. Truly external enforcement requires GitHub's "require workflows to pass before merging" rulesets that reference a workflow from a separate, centrally owned repository. GitHub currently offers that rule for organization/enterprise rulesets; on this personal-account repository the rulesets API rejects the `workflows` rule (`422 Invalid rule 'workflows'`). If the project moves to an organization, the next hardening step is to require a workflow from a separate org-owned repository via an organization ruleset, or to require checks from a dedicated GitHub App/external CI service whose check context is restricted by `app_id`.

In the meantime, the ultimate protection is that CI has no publishing rights: even a tampered CI run cannot publish to npm. Publishing is a manual maintainer action from a reviewed `main` with npm 2FA and verified tarballs ([RELEASING.md](RELEASING.md)).

### npm publishing

- Published packages are **inert**: no `preinstall`, `install`, `postinstall`, `prepare`, `prepack`, `prepublishOnly` or other lifecycle scripts. This is enforced in CI by [`scripts/check-publish-safety.mjs`](scripts/check-publish-safety.mjs).
- The guard also fails CI if a package adds dependencies outside the reviewed allowlist (`zod` only for `fieldllm-core`; `fieldllm-core` only for `fieldllm`), uses non-registry dependency specs, adds `publishConfig` overrides, ships files outside `dist/`, adds native addons or `.npmrc` files, or imports bare modules outside `node:` builtins, relative files and the allowlist.
- `files` is `["dist"]`; the tarballs contain only compiled JavaScript, type declarations, source maps, `README.md`, `LICENSE` and `package.json`.
- Publishing is a manual maintainer action from a clean, reviewed `main` after `pnpm check` and a clean-install smoke test, with npm 2FA (`auth-and-writes`). See [RELEASING.md](RELEASING.md).
- npm session tokens live only in the maintainer's user-level `~/.npmrc` (never in the repository) and are logged out when no longer needed. The maintainer's npm account has 2FA for writes; no bypass-2FA granular tokens are used.

### Dataset and site

- Reports in `data/reports/` are plain JSON validated by the schema and semantic checks in CI; they contain measurements and hardware metadata only. They are never executed.
- The site is a static Astro build from validated JSON with no backend, no accounts, no tracking and no client-side remote scripts.

## A note on trust

No process is perfect: a maintainer can still make a mistake, and third-party dependencies (such as `astro` for the site or `zod` for the schema) are outside this repository's control. Pin your installs, review release diffs, and report anything that looks off.

<!-- guard sensitive probe -->
