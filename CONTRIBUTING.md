# Contributing to fieldllm

Thanks for helping build an open, measured dataset for local LLMs. There are two main ways to contribute: **submit a field report** from your machine (no code needed), or **improve the CLI, site, docs or dataset tooling**.

By participating you agree to our [Code of Conduct](CODE_OF_CONDUCT.md). For security issues, follow [SECURITY.md](SECURITY.md) — never open a public issue for a vulnerability.

## Ways to contribute

| Way | Time | Start here |
| --- | --- | --- |
| Submit a field report | ~5 min (plus benchmark time) | `fieldllm bench` → `fieldllm submit <report.json>` |
| Pick a good first issue | hours | [Good first issues](https://github.com/manustik/fieldllm/issues?q=is%3Aissue%20state%3Aopen%20label%3A%22good%20first%20issue%22) |
| Improve docs or translations | 30 min+ | Spanish docs/site, runtime guides, methodology clarifications |
| Build CLI/site features | hours | Open an issue or discussion first for non-trivial changes |
| Share and discuss | minutes | [Discussions](https://github.com/manustik/fieldllm/discussions) · share reports or the site with your community |

## Submitting a field report (5-minute version)

1. Install and measure on the machine you want to report:

   ```bash
   npm install -g fieldllm
   fieldllm detect
   fieldllm bench --reporter your-handle
   ```

   `fieldllm bench` writes `<id>.json` in the current directory.

2. Share it:

   ```bash
   fieldllm submit <id>.json
   ```

   `fieldllm submit` validates the report locally (schema + semantic checks, rejects example reports), forks `manustik/fieldllm` if needed, creates a `report/<id>` branch, adds `data/reports/<id>.json` and opens a pull request with a summary table of your measurements. It needs the GitHub CLI authenticated (`gh auth login`, see <https://cli.github.com/>). Use `--dry-run` to preview the PR body without calling GitHub.

3. Wait for review. CI (`check`) validates the report and runs the publish-safety guards. The maintainer (`@manustik`) reviews and approves every PR before it is squash-merged, and the site updates automatically on merge.

**Prefer doing it by hand?** Copy the report to `data/reports/<id>.json` (file name must match the report's `id` field), run `pnpm validate:data`, and open a pull request.

Rules for reports:

- Only submit measurements from a machine you actually ran. Do not edit numbers by hand.
- One report per run. If hardware, runtime, model, quantization or notable settings change, run `fieldllm bench` again to create a new report.
- Do not edit or delete other people's reports. Open an issue if something looks wrong.
- Keep `notes` short and factual (runtime flags, unusual conditions). Do not put personal data in `reporter` or `notes`.
- Reports with `source: "example"` are rejected in `data/reports/` by CI (`--field-only`).

## How pull requests are reviewed

- `main` is protected. Every change lands through a pull request with green CI (`check`), an approving review from the code owner (`@manustik`, see `.github/CODEOWNERS`), resolved review conversations and an up-to-date branch; history is linear.
- Only **squash merge** is enabled; force pushes and branch deletion are blocked, and head branches are deleted automatically after merge.
- External contributors work from forks. PR workflows from forks require maintainer approval before running and never receive repository secrets.
- Keep pull requests focused, link the related issue and fill in the PR template.
- Security-sensitive surfaces (`.github/`, `packages/`, `scripts/`, `package.json`, lockfile, `publishConfig`, dependencies, `files`/`bin`, workflows) get extra review. Explain any change there; do not touch them just to make CI pass.
- A required base-branch guard (`security-guard` workflow, triggered by `workflow_run` from `main` after CI finishes) fails any PR that touches `.github/**`, `scripts/**`, root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `SECURITY.md`, `RELEASING.md` or package `package.json`/`tsconfig.json` until the maintainer reviews those changes and adds the `security-approved` label. Only the maintainer can add labels — it is an explicit approval step, not a bypass. After adding the label, the maintainer re-runs the `Security guard` workflow to publish the passing check.

## Supply-chain rules (npm packages)

We publish `fieldllm` and `fieldllm-core` to npm. CI runs `pnpm verify:publish-safety` and fails if a publishable package:

- adds install/lifecycle scripts (`preinstall`, `install`, `postinstall`, `prepare`, `prepack`, `prepublishOnly`, `publish`, ...)
- adds runtime dependencies outside the reviewed allowlist (`zod` for core, `fieldllm-core` for the CLI) or uses non-registry dependency specs
- adds `publishConfig` overrides (other than `{ "access": "public" }`)
- ships files outside `dist/`, changes `files`/`bin`, adds native addons or commits an `.npmrc`
- imports bare modules outside `node:` builtins, relative files and the allowlist

If a change truly requires updating the allowlist, explain why in the PR; the maintainer updates `scripts/check-publish-safety.mjs` deliberately in a reviewed change.

Never commit tokens, `.npmrc`, `.env` files or credentials. Never add secrets to workflows, never use `pull_request_target`, and never expose repository secrets to PR code. Only the maintainer publishes releases, manually with npm 2FA — see [RELEASING.md](RELEASING.md).

## Development

Requirements: Node.js 20+, pnpm 10+.

```bash
pnpm install
pnpm build      # builds fieldllm-core, the fieldllm CLI and the Astro site
pnpm test       # vitest suites for core and CLI
pnpm check      # build + publish-safety guard + tests + validate data/reports and data/examples
```

Useful commands:

```bash
node packages/cli/dist/index.js --help
node packages/cli/dist/index.js detect
node packages/cli/dist/index.js bench --profiles short-chat --repeats 1
node packages/cli/dist/index.js submit data/reports/<id>.json --dry-run
pnpm dev:site                                  # http://localhost:4321
FIELDLLM_INCLUDE_EXAMPLES=1 pnpm build:site    # preview the site with the synthetic example
pnpm schema                                    # regenerate schema/report.schema.json
pnpm verify:publish-safety                     # npm supply-chain guard (after pnpm build)
```

### Project structure

- `packages/core` — Zod report schema, workload profile definitions, verdict rules, semantic validation, JSON Schema output. Shared by the CLI and the site.
- `packages/cli` — the `fieldllm` binary: argv parsing, hardware detection (`hardware.ts`), runtime probing (`runtimes.ts`), prompt builder (`prompts.ts`), measurement (`bench.ts`), report building (`report.ts`), pull-request submission (`submit.ts`) and validation (`validate.ts`).
- `site/` — Astro static site. Reads `data/reports/*.json` at build time, validates each file with `fieldllm-core`, renders the filterable table, report detail pages, contribute page and methodology page.
- `data/reports/` — field reports; `data/examples/` — synthetic examples; `docs/` — banner, screenshot and launch kit; `scripts/` — CI guards.

### Design rules

- **Measurements are facts; verdicts are rules.** Never store verdicts in reports. If thresholds change, update `packages/core/src/verdicts.ts` and the methodology page together.
- **Cache-bust every prompt.** Each run uses a fresh session nonce and variant in its opening tokens so runtime prompt caches cannot inflate prefill. Keep prompts deterministic for a given `(profile, targetTokens, variant, nonce)` and add tests for any change.
- **Schema changes need a migration story.** `schemaVersion` is currently `1`. Adding optional fields is fine; breaking changes require bumping `SCHEMA_VERSION` and handling old reports in the site (or adding a migration script).
- **No fabricated data.** Examples must live in `data/examples/` and carry `source: "example"`. Do not add synthetic reports to `data/reports/`.
- **Privacy by default.** Do not add fields that could identify a person or machine (hostnames, usernames, IPs, prompts, outputs, keys). `reporter` stays optional.
- **CLI stdout is data.** `fieldllm bench --out -` must keep stdout as pure JSON; progress and logs go to stderr.
- **Zero heavy CLI dependencies.** The CLI only depends on `fieldllm-core` and Node's standard library; `fieldllm-core` only depends on `zod`. Keep it installable with a fast `npm install -g` and keep `pnpm verify:publish-safety` passing.

### Making changes

1. Open an issue or discussion for non-trivial changes (new profile, schema change, new runtime, new dependency) so the design can be agreed first. Check the [good first issues](https://github.com/manustik/fieldllm/issues?q=is%3Aissue%20state%3Aopen%20label%3A%22good%20first%20issue%22) if you want something scoped.
2. Create a branch from `main` in your fork and keep pull requests focused.
3. Add or update tests. Measurement math and prompt generation live in `packages/cli/src/bench.ts` and `packages/cli/src/prompts.ts`; the mock OpenAI-compatible server and fake `gh` runner in `packages/cli/test/` are the place for end-to-end tests.
4. Make sure `pnpm check` passes and include a short note about what you measured or verified.
5. Fill in the PR template. Pull requests to `main` require green CI and approval from `@manustik`; do not push directly to `main`.

### Adding a workload profile

Touch points:

- `PROFILE_IDS` and `profileResultSchema` in `packages/core/src/schema.ts`
- `PROFILES` and `DEFAULT_PROFILE_IDS` in `packages/core/src/profiles.ts`
- Verdict logic and thresholds in `packages/core/src/verdicts.ts`
- `buildPrompt` in `packages/cli/src/prompts.ts` (deterministic per variant/nonce; cache-busted from the opening tokens)
- The methodology page, `README.md`, `README.es.md` and, if useful, a new example report
- Tests and docs

## License

By contributing, you agree that code contributions are licensed under MIT and data contributions under CC BY 4.0.
