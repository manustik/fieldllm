# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Package versions: `fieldllm` (CLI) and `fieldllm-core` (shared schema/verdicts).

## [Unreleased]

### Security

- Updated transitive site-build dependencies via pnpm overrides (`css-select@7.0.0`, `css-what@8.1.0`, `domhandler@6.0.1`, `domutils@4.1.2`, `nth-check@3.0.1`) to clear the Dependabot/npm audit advisories (domutils/css-what; 2 high + 7 moderate). `pnpm audit` reports no known vulnerabilities and the site still builds and tests pass.

### Added

- CLI: `fieldllm doctor [--json] [--runtime <name>] [--base-url <url>] [--model <id>]` diagnoses hardware, local runtime reachability/version, loaded models, model metadata and context window (llama.cpp `/props`, Ollama `/api/ps` or `OLLAMA_CONTEXT_LENGTH`, LM Studio `/api/v0/models`, OpenAI `/v1/models`), prints actionable recommendations and exits non-zero when not ready to benchmark. Covered by mocked-server tests and documented in both READMEs and the CLI README.
- CLI: `fieldllm compare` now supports case-insensitive `--filter <text>` (device, model, runtime, reporter, verdicts), deterministic `--sort <field>` (`date`, `device`, `model`, `runtime`, `reportId`, `reporter`) and `--csv` output (RFC 4180 escaping, formula-injection protection via `fieldllm-core/export`). `fieldllm sweep` now supports `--skip-existing` to reuse existing reports for the selected runtime in `--out` and `--json` for a machine-readable summary with written/skipped/failed counts and per-model results. Docs updated in both READMEs and the CLI README; covered by new compare/sweep tests.
- Site/docs: Spanish homepage at `/es/` with translated hero, stats, report table, filters, export controls, feature cards, localized dates/verdict labels (`Fluido`, `Usable`, `Lento`, `No recomendado`) and language-switch/nav links across English and Spanish pages. Added [`docs/runtimes.es.md`](docs/runtimes.es.md), linked from the Spanish methodology page and `README.es.md` (English [`docs/runtimes.md`](docs/runtimes.md) remains available). Closes F3/F4.
- CLI: `fieldllm export [paths...] [--format csv|jsonl] [--out <file>]` flattens report files and directories offline into CSV (default) or JSON Lines, reusing the shared `fieldllm-core` export records, RFC 4180 quoting and spreadsheet-formula-injection protection. Outputs to stdout by default or writes a file with `--out` (creating parent directories); with no paths it exports `data/reports`. Covered by CLI and core tests; documented in both READMEs and the CLI README.
- Site: Atom feed at `/feed.xml` listing the 30 most recent reports with title, absolute report link, updated timestamp, model/runtime summary and verdicts; linked from the layout `<head>` (`rel="alternate"`) and footer, with base-aware absolute URLs.
- CLI: runtime version detection now also reads vLLM `/version` (plain text or JSON) and llama.cpp server `/props` (`build_info`, with version fallbacks), alongside Ollama `/api/version`; `detect`, `bench` and `sweep` reports record the detected version. Best-effort lookups ignore missing, malformed, HTML or oversized responses; covered by mocked-server tests.
- Site: Spanish versions of the Contribute and Methodology pages at `/es/contribute/` and `/es/methodology/`, with a language switch in the header and footer, localized navigation/footer copy and base-aware links. Thresholds and profile names still come from `fieldllm-core` so numbers stay identical to the English pages; English pages are unchanged. Closes #7.
- Docs: added [`docs/runtimes.md`](docs/runtimes.md) with copy-paste recipes for Ollama (`OLLAMA_CONTEXT_LENGTH` / `num_ctx`), LM Studio, llama.cpp server and vLLM, plus common pitfalls (context truncation, model selection, ports, `stream_options` fallback); linked from both READMEs, the CLI README and the methodology page. Closes #11.
- CLI: LM Studio reports now read model metadata from the runtime's native `GET /api/v0/models` endpoint (`arch` as `family`, `quantization`), falling back to model-id inference when the endpoint is missing, unreachable, malformed or does not list the model. Shared `fetchRuntimeModelMeta`/`mergeModelMeta` helpers cover `bench` and `sweep`; closes #8.
- `fieldllm bench` now prints a clear warning when the runtime reports prompt tokens far below the profile target (for example after Ollama truncates the 8k prompt to a smaller default context window), suggesting how to raise the context window or lower `--context-tokens`. Covered by unit tests and documented in both READMEs, the CLI README and the methodology page.
- Site: the home page can export the currently filtered view as CSV (RFC 4180 quoting plus spreadsheet-formula-injection protection) or JSON, and the full validated dataset is published as static `/reports.json` (with `exportedAt`/`generatedAt`, count and CC BY 4.0 notice). Export helpers live in `fieldllm-core/export` with unit tests; closes #9.
- CLI: `fieldllm compare <report.json|dir> [...] [--markdown|--json]` renders side-by-side comparisons of local reports (verdicts, TTFT, prefill, decode, hardware, model, runtime), with a pipe/newline-safe Markdown table for issues and PRs and structured JSON for tooling. `fieldllm sweep --models a,b [--out <dir>]` benchmarks several models against one runtime endpoint, warming up each model once, writing one report per successful model, continuing on failures, and printing a comparison table at the end. `resolveRuntime()` is split out of `resolveTarget()` for reuse; covered by new compare/sweep tests with a mock OpenAI-compatible server.
- Site: full visual redesign (light/dark design tokens, gradient hero with a terminal quick-start card and copy button, stat cards, icon feature cards, refreshed report table, filters, report detail and contribute/methodology pages) while keeping filters, CSV/JSON export and the static `/reports.json` endpoint unchanged. Dataset now includes real short-chat reports for `qwen2.5:1.5b` and `llama3.2:3b` on the CPU-only Intel UHD 730 machine, produced with `fieldllm sweep`.

## [0.2.0] - 2026-12-17

Published as `fieldllm@0.2.0` (uses `fieldllm-core@0.1.0`).

### Added

- `fieldllm submit <report.json>` to validate a report and open a pull request adding it to `data/reports/<id>.json` using the GitHub CLI (`gh api`), with no repository clone or local git state required. Contributors get a fork and cross-repository PR; the maintainer opens a branch and PR directly. Supports `--repo <owner/name>` and `--dry-run`.
- Unit tests with an injected fake `gh` runner covering maintainer flow, contributor/fork flow, auth errors, missing `gh`, existing branches, dry-run, example rejection, file validation and PR body generation.
- `scripts/check-publish-safety.mjs` and the `pnpm verify:publish-safety` check: fails CI if a publishable package adds lifecycle/install scripts, dependencies outside the reviewed allowlist, non-registry dependency specs, `publishConfig` overrides, files outside `dist/`, native addons, a committed `.npmrc`, or bare imports outside `node:`/relative/allowlist. Runs in CI and the Pages deploy workflow.
- Repository governance files: `.github/CODEOWNERS` (`@manustik` review on everything), `SECURITY.md`, `RELEASING.md`, `CHANGELOG.md`, `CONTRIBUTING.md` overhaul, `CODE_OF_CONDUCT.md`, Dependabot config for npm and GitHub Actions, issue templates (bug report, feature request) and a pull request template.
- Community docs and assets: README overhaul with banner, screenshot, badges, runtime table, contribution paths and roadmap; Spanish README (`README.es.md`); `docs/launch.md` launch kit.
- Site: new `/contribute/` page, hero/footer links to Contribute, CTA band inviting visitors to add their machine, Open Graph/canonical metadata, and contributing/security details in the methodology page.
- `fieldllm bench` now suggests `fieldllm submit <file>` when the report is written outside `data/reports/`.

### Security

- `main` branch protection: pull requests required, 1 approving review from code owner `@manustik`, approval of the most recent push, stale reviews dismissed, required `check` CI status with strict/up-to-date branch, resolved conversations, linear history, no force pushes, no branch deletion; squash-only merges with automatic head-branch deletion.
- GitHub Actions hardening: read-only default workflow permissions (Actions cannot approve PRs), least-privilege per-workflow/per-job permissions, fork PR workflows require maintainer approval, no `pull_request_target`, no secrets in PR workflows, all workflow actions pinned to full-length commit SHAs, Dependabot alerts and automated security fixes, secret scanning with push protection, private vulnerability reporting.
- Publishing remains manual, maintainer-only and protected by npm 2FA. No npm token is stored in CI, and no workflow auto-publishes.
- npm session tokens are kept only in the maintainer's user-level `~/.npmrc` and logged out when no longer needed.

## [0.1.0] - 2026-12-17

First public release: `fieldllm@0.1.0` and `fieldllm-core@0.1.0`.

### Added

- CLI: `fieldllm detect`, `bench`, `profiles`, `validate`, `schema`.
- Workload profiles: `short-chat` (~256 prompt tokens, up to 128 output tokens, 3 runs) and `long-context` (~8,192 prompt tokens, up to 64 output tokens, 1 run).
- Metrics: TTFT, effective prefill (tok/s), decode (tok/s), prompt/output tokens, per-profile verdicts (`Smooth` / `Usable` / `Sluggish` / `Not recommended`) derived from measured medians.
- Cache-busted prompts: every run uses a fresh session nonce and variant in the opening tokens so Ollama/llama.cpp prompt caching cannot inflate results.
- Runtime support: Ollama (version and model metadata from native API), LM Studio, llama.cpp server, vLLM and any OpenAI-compatible endpoint; retry without `stream_options` when a server rejects it, with estimated token usage flagged when the API omits usage.
- Report schema (Zod + generated JSON Schema) with semantic validation; privacy-conscious hardware detection (no hostname, username, IP or serial).
- Static Astro site deployed to GitHub Pages at <https://manustik.github.io/fieldllm/> with filterable reports, report detail pages and methodology page.
- First real field report: `llama3.2:1b` on an Intel i5-12400 (CPU-only), Ollama 0.40.23 — `short-chat` Usable (TTFT 1.44 s, decode 12.1 tok/s), `long-context` Sluggish (6,583-token prompt, TTFT 53.1 s, prefill 123.9 tok/s, decode 7.6 tok/s).

[0.2.0]: https://www.npmjs.com/package/fieldllm/v/0.2.0
[0.1.0]: https://www.npmjs.com/package/fieldllm/v/0.1.0
