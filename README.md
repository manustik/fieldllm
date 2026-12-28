# fieldllm

![fieldllm — field reports for local LLMs](docs/banner.svg)

**Field reports for local LLMs.** Crowdsourced, workload-based benchmarks that answer: _will this model actually run well on my machine?_

**English** · [Español](README.es.md)

[![CI](https://github.com/manustik/fieldllm/actions/workflows/ci.yml/badge.svg)](https://github.com/manustik/fieldllm/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/fieldllm?color=2354e6)](https://www.npmjs.com/package/fieldllm)
[![Live site](https://img.shields.io/badge/site-manustik.github.io%2Ffieldllm-0c6b45)](https://manustik.github.io/fieldllm/)
[![Code license: MIT](https://img.shields.io/badge/code-MIT-2354e6.svg)](LICENSE)
[![Data license: CC BY 4.0](https://img.shields.io/badge/data-CC%20BY%204.0-2354e6.svg)](data/README.md)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

[Live site](https://manustik.github.io/fieldllm/) · [npm](https://www.npmjs.com/package/fieldllm) · [Methodology](https://manustik.github.io/fieldllm/methodology/) · [Contribute](https://manustik.github.io/fieldllm/contribute/) · [Contributing guide](CONTRIBUTING.md) · [Security](SECURITY.md)

> **New here?** Run `fieldllm bench` on your machine and open a pull request with `fieldllm submit <report.json>` — your hardware becomes a data point in an open dataset. No code or git clone required. See [Share a field report](#share-a-field-report).

![fieldllm site screenshot](docs/screenshot.jpg)

## Why not another leaderboard?

Most local-LLM benchmarks give you one composite score from a short prompt. That hides the two things people actually run into:

- **Long context is a different workload.** RAG and coding agents send thousands of tokens before the model replies. What matters there is prefill speed and time to first token — exactly where CPU offload and small GPUs collapse.
- **The runtime matters as much as the GPU.** The same model on the same card behaves differently on Ollama, llama.cpp server, LM Studio or vLLM. Reports record the runtime and version.

`fieldllm` measures two workload profiles, stores the raw runs with provenance, and shows a verdict per profile instead of a single number:

| Profile | Prompt | Output | Answers |
| --- | --- | --- | --- |
| `short-chat` | ~256 tokens | up to 128 tokens (3 runs) | Does everyday chat feel smooth? |
| `long-context` | ~8,192 tokens | up to 64 tokens (1 run) | Is 8k-context RAG / coding-agent use viable, or does prefill collapse? |

Each report records **TTFT**, **effective prefill (tok/s)**, **decode (tok/s)**, prompt/output tokens, runtime name and version, model metadata, settings and every raw run. Verdicts are derived from the measurements at display time — see the [methodology](https://manustik.github.io/fieldllm/methodology/) for thresholds, privacy and limitations.

## Quick start

Requirements: Node.js 20+ and a local OpenAI-compatible runtime (Ollama, LM Studio, llama.cpp server, vLLM, or any server exposing `/v1/chat/completions` and `/v1/models`).

```bash
npm install -g fieldllm
fieldllm detect
fieldllm bench
```

`fieldllm bench` writes a reproducible `<id>.json` report into the current directory. To share it:

```bash
fieldllm submit <id>.json
```

`submit` validates the report, then opens a pull request adding it to `data/reports/` using the GitHub CLI (`gh auth login` once). Contributors get a fork and PR automatically; you don't need to clone the repository.

> **Ollama and the `long-context` profile:** Ollama's default context window may be smaller than 8k tokens, which can truncate the prompt. Raise it before benchmarking (for example start Ollama with `OLLAMA_CONTEXT_LENGTH=8192`, or create a model with `num_ctx` 8192) and mention it in `--notes`. `fieldllm bench` prints a warning when the runtime reports far fewer prompt tokens than the target, which usually means the prompt was truncated.

On CPU only? Start with the short profile and a small model:

```bash
ollama pull llama3.2:1b
fieldllm bench --profiles short-chat --repeats 1
```

### Common options

| Flag | Description |
| --- | --- |
| `--runtime <name>` | `ollama`, `lm-studio`, `llama-cpp`, `vllm`, `mlx`, `openai-compatible` |
| `--base-url <url>` | Explicit OpenAI-compatible base URL, e.g. `http://127.0.0.1:11434/v1` |
| `--model <id>` | Model id (defaults to the only loaded model) |
| `--profiles <list>` | `short-chat`, `long-context` or `all` (default: both) |
| `--repeats <n>` | Override repeats per profile |
| `--context-tokens <n>` | Override the `long-context` target prompt size |
| `--reporter <handle>` | Optional handle to include in the report |
| `--notes <text>` | Optional free-form note (max 2000 characters) |
| `--out <file\|dir\|->` | Output path (`-` prints report JSON to stdout) |
| `--skip-warmup` | Skip the untimed warm-up request |

Other commands:

```bash
fieldllm submit <report.json> [--repo <owner/name>] [--dry-run]
fieldllm compare <report.json|dir> [...] [--markdown|--json]
fieldllm doctor [--json] [--runtime <name>] [--base-url <url>] [--model <id>]
fieldllm export [paths...] [--format csv|jsonl] [--out <file>]
fieldllm sweep --models llama3.2:1b,llama3.2:3b --out reports/
fieldllm validate data/reports --field-only
fieldllm profiles
fieldllm schema --out schema.json
fieldllm --help
```

### Doctor

```bash
fieldllm doctor                    # diagnose hardware, runtimes, models and context window
fieldllm doctor --json             # machine-readable report
fieldllm doctor --runtime llama-cpp --model llama3.2:3b
```

`doctor` checks hardware, probes reachable local runtimes (or explicit `--runtime`/`--base-url`), lists loaded models, looks up model metadata and tries to read the runtime context window (llama.cpp `/props`, Ollama `/api/ps` or `OLLAMA_CONTEXT_LENGTH`, LM Studio `/api/v0/models`, OpenAI `/v1/models` where exposed). It warns when no runtime/model is available or when the context window looks too small for the ~8k `long-context` prompt, prints actionable recommendations, and exits `0` only when ready to benchmark (`--json` prints the same diagnostics as structured data).

## Compare and sweep

Compare local reports side by side — verdict per profile, TTFT, prefill, decode, hardware, model and runtime — without touching the network:

```bash
fieldllm compare reports/*.json
fieldllm compare reports/ --markdown     # paste into an issue, PR or Discussion
fieldllm compare a.json b.json --json
```

- `compare` accepts report files and/or directories of reports. Self-hosted reports from different runtimes compare cleanly because each row keeps its runtime version. Use `--filter <text>` for a case-insensitive match over device, model, runtime, reporter and verdicts, `--sort <field>` (`date`, `device`, `model`, `runtime`, `reportId`, `reporter`) for deterministic ordering, and `--csv` for a spreadsheet-friendly CSV table (mutually exclusive with `--json`/`--markdown`).

Export reports offline as a flat table for spreadsheets, notebooks and scripts:

```bash
fieldllm export data/reports --format csv --out reports.csv
fieldllm export data/reports --format jsonl > reports.jsonl
```

`export` accepts report files and/or directories (defaults to `data/reports`). CSV is the default format and includes the column header; JSONL writes one compact flat record per line. Both reuse the RFC 4180 quoting and spreadsheet-formula-injection protection from the site export. Output goes to stdout unless `--out <file>` is given (parent directories are created).

Benchmark several models on one runtime endpoint and write one report per model:

```bash
fieldllm sweep --models llama3.2:1b,llama3.2:3b --profiles short-chat --repeats 1 --out reports/
```

`sweep` warms up each model once (unless `--skip-warmup`), writes `<id>.json` per successful model into `--out <dir>` (default: current directory), prints a comparison table at the end, and keeps going if a model fails (exiting non-zero after processing the rest). It accepts the same runtime/profile options as `bench` (`--runtime`, `--base-url`, `--profiles`, `--repeats`, `--context-tokens`, `--reporter`, `--notes`, `--force`). `--skip-existing` skips models that already have a report for that runtime in `--out` (including it in the comparison), and `--json` prints a machine-readable execution summary to stdout. Each sweep targets one runtime endpoint; use `fieldllm compare` to compare reports produced by different runtimes.

## Share a field report

1. **Run** `fieldllm bench` on the machine you want to report.
2. **Submit** the generated file:

   ```bash
   fieldllm submit <id>.json
   ```

   `fieldllm submit` validates the report locally (schema + semantic checks, rejects example reports), forks the repository if needed, creates a `report/<id>` branch, pushes `data/reports/<id>.json` and opens the pull request with a summary table of your measurements. Use `--dry-run` to preview the PR body without calling GitHub.

3. **Wait for review.** CI validates the report and runs the publish-safety guards; the maintainer (`@manustik`) reviews and approves every PR before it is squash-merged. Once merged, the site includes your machine.

Prefer doing it by hand? Copy the report to `data/reports/<id>.json` (file name must match the report `id`), run `pnpm validate:data`, and open a pull request. Only submit measurements you actually ran, and do not edit numbers by hand. Reports with `source: "example"` are rejected in `data/reports/`.

**No GPU?** You can still help: improve docs or translations, pick a [good first issue](https://github.com/manustik/fieldllm/issues?q=is%3Aissue%20state%3Aopen%20label%3A%22good%20first%20issue%22), build site/CLI features, or share the dataset. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Supported runtimes

| Runtime | Default endpoint | Notes |
| --- | --- | --- |
| Ollama | `http://127.0.0.1:11434/v1` | Version and model metadata read from `/api/version` and `/api/tags` |
| LM Studio | `http://127.0.0.1:1234/v1` | OpenAI-compatible server; model metadata (arch, quantization) read from native `/api/v0/models` when available |
| llama.cpp server | `http://127.0.0.1:8080/v1` | OpenAI-compatible server; version read from `/props` (`build_info`) when available |
| vLLM | `http://127.0.0.1:8000/v1` | OpenAI-compatible server; version read from `/version` when available |
| Anything else | `--base-url <url>` | Any server exposing `/v1/models` and `/v1/chat/completions` |

See [docs/runtimes.md](docs/runtimes.md) for copy-paste setup recipes for Ollama, LM Studio, llama.cpp server and vLLM, including context-length settings, default URLs and common pitfalls.

## What gets collected

A report contains: OS name/version, CPU architecture/model, logical cores, RAM, GPU name(s) with optional VRAM/driver/backend, runtime name and version, model id and metadata, profile settings, raw per-run metrics, an optional reporter handle and optional notes.

It does **not** contain: hostname, username, IP address, prompts, model outputs, API keys or files. Reports are plain JSON files reviewed in Git and published under CC BY 4.0. The site also publishes the full validated dataset as static JSON at [`/reports.json`](https://manustik.github.io/fieldllm/reports.json), an Atom feed of the latest reports at [`/feed.xml`](https://manustik.github.io/fieldllm/feed.xml), and can export the currently filtered table view as CSV or JSON.

## Contributing

Contributions of every size are welcome — a single benchmark run is a real contribution.

- **Field reports:** `fieldllm bench` → `fieldllm submit <report.json>` (see above).
- **Code, site, docs, translations:** start with a [good first issue](https://github.com/manustik/fieldllm/issues?q=is%3Aissue%20state%3Aopen%20label%3A%22good%20first%20issue%22) or open an issue/discussion before a larger change. Read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md).
- **Questions and ideas:** use [GitHub Discussions](https://github.com/manustik/fieldllm/discussions).
- **Security:** never report vulnerabilities in a public issue — follow [SECURITY.md](SECURITY.md) (private GitHub advisory).

**How changes land:** `main` is protected. Every pull request needs green CI (`check`), review approval from the code owner (`@manustik`), resolved conversations and an up-to-date branch; only squash merge is enabled, force pushes and branch deletion are blocked. Fork PR workflows require maintainer approval and never receive secrets. Published npm packages are inert (no install/lifecycle scripts), have an allowlisted runtime dependency set and are released manually by the maintainer with 2FA — see [SECURITY.md](SECURITY.md) and [RELEASING.md](RELEASING.md).

## Repository layout

```
packages/core   Shared Zod schema, workload profiles, verdict rules, JSON Schema generator (fieldllm-core)
packages/cli    The fieldllm CLI: detect, bench, submit, validate, profiles, schema
site/           Static Astro site generated from data/reports at build time
data/reports/   Community field reports (one JSON file per report, named <id>.json)
data/examples/  Synthetic examples for docs and tests
docs/           Banner, screenshot and launch kit
scripts/        CI guards (publish safety)
schema/         Generated JSON Schema for report files
```

## Development

```bash
pnpm install
pnpm build
pnpm test
pnpm check                     # build + publish-safety guard + tests + data/example validation
node packages/cli/dist/index.js bench --profiles short-chat --repeats 1
pnpm dev:site                  # Astro dev server on http://localhost:4321
FIELDLLM_INCLUDE_EXAMPLES=1 pnpm build:site   # preview the site with the synthetic example
pnpm schema                    # regenerate schema/report.schema.json
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for structure, design rules and the PR checklist.

## Roadmap

- [x] Two workload profiles with verdicts and cache-busted prompts
- [x] `fieldllm submit` to open dataset PRs via `gh`
- [x] `fieldllm compare` and `fieldllm sweep` for side-by-side comparisons and model matrices
- [x] Repository governance + npm supply-chain guards, Dependabot and security policy
- [ ] More workload profiles (multi-turn agent loop, RAG-style prompt with instructions buried mid-context)
- [ ] Richer runtime metadata (LM Studio, llama.cpp server, MLX, vLLM) and multi-GPU reporting
- [x] Site: filtered JSON/CSV export and full `/reports.json` dataset endpoint
- [ ] Site: estimator pages when no measured report exists yet
- [ ] Spanish docs/site translation and community-written runtime guides
- [ ] Open data export (SQLite/Parquet) and release provenance via trusted publishing

Have an idea or want to own one of these? Open a [discussion](https://github.com/manustik/fieldllm/discussions) or an issue.

## License

- Code: [MIT](LICENSE)
- Data in `data/`: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
