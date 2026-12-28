# fieldllm

**Field reports for local LLMs.** Run a one-command workload benchmark against your local model and share a reproducible report as a pull request.

`fieldllm` measures two workloads against an OpenAI-compatible local runtime (Ollama, LM Studio, llama.cpp server, vLLM…):

- `short-chat` — ~256 prompt tokens, up to 128 output tokens (3 runs). Answers: does everyday chat feel smooth?
- `long-context` — ~8,192 prompt tokens, up to 64 output tokens (1 run). Answers: is long-context RAG / coding-agent use viable, or does prefill collapse?

It reports **TTFT**, **prefill tok/s**, **decode tok/s**, token counts and a verdict per profile — no single composite score hiding the trade-offs.

## Install

```bash
npm install -g fieldllm
```

Requires Node.js 20+ and a local runtime exposing OpenAI-compatible `/v1/models` and `/v1/chat/completions`. See [`docs/runtimes.md`](../../docs/runtimes.md) for runtime setup recipes (Ollama context length, LM Studio, llama.cpp server, vLLM) and common pitfalls.

## Usage

```bash
fieldllm detect      # detected hardware + reachable local runtimes
fieldllm doctor      # diagnose hardware, runtime, model and context window
fieldllm bench       # measure the loaded model and write <id>.json
fieldllm submit <id>.json   # validate the report and open a pull request (uses GitHub CLI gh)
fieldllm compare reports/*.json   # compare reports side by side (--markdown / --json)
fieldllm export data/reports --format csv --out reports.csv   # offline CSV/JSONL export
fieldllm sweep --models a,b --out reports/   # one report per model on the current runtime
fieldllm profiles    # list workload profiles
fieldllm validate data/reports --field-only
fieldllm --help
```

Common options for `bench`:

| Flag | Description |
| --- | --- |
| `--runtime <name>` | `ollama`, `lm-studio`, `llama-cpp`, `vllm`, `mlx`, `openai-compatible` |
| `--base-url <url>` | Explicit OpenAI-compatible base URL, e.g. `http://127.0.0.1:11434/v1` |
| `--model <id>` | Model id (defaults to the only loaded model) |
| `--profiles <list>` | `short-chat`, `long-context` or `all` (default: both) |
| `--repeats <n>` | Override repeats per profile |
| `--context-tokens <n>` | Override the `long-context` target prompt size |
| `--reporter <handle>` | Optional handle to include in the report |
| `--notes <text>` | Optional note (max 2000 characters) |
| `--out <file\|dir\|->` | Output path (`-` prints report JSON to stdout) |
| `--skip-warmup` | Skip the untimed warm-up request |

Example on a CPU-only machine:

```bash
ollama pull llama3.2:1b
fieldllm bench --profiles short-chat --repeats 1
```

> For the `long-context` profile with Ollama, make sure the server context window is at least 8k tokens (for example start Ollama with `OLLAMA_CONTEXT_LENGTH=8192`) and record it in `--notes`; otherwise Ollama truncates the prompt and the report will show fewer prompt tokens than expected. `fieldllm bench` prints a warning when reported prompt tokens fall far below the target.

> For LM Studio, `bench` and `sweep` enrich the report with model metadata from the native `/api/v0/models` endpoint (`arch` as family and `quantization`). If that endpoint is unavailable or returns an unexpected response, the CLI falls back to inferring metadata from the model id.

## Compare and sweep

```bash
fieldllm compare reports/*.json            # side-by-side terminal table
fieldllm compare reports/ --markdown       # Markdown table for issues, PRs and Discussions
fieldllm compare a.json b.json --json      # machine-readable comparison
fieldllm sweep --models llama3.2:1b,llama3.2:3b --profiles short-chat --repeats 1 --out reports/
```

- `compare` loads report files and/or directories and shows verdicts, TTFT, prefill, decode, hardware, model and runtime; missing profiles render as `-`. Supports `--filter <text>`, `--sort <field>` and `--csv` in addition to `--json`/`--markdown`.
- `sweep` supports `--skip-existing` (skip models with an existing report for the runtime in `--out`) and `--json` (machine-readable summary with written/skipped/failed counts and per-model results).
- `export` flattens report files and/or directories offline into CSV (`--format csv`, default) or JSON Lines (`--format jsonl`) for spreadsheets, notebooks and scripts. It uses the same RFC 4180 quoting and spreadsheet-formula-injection protection as the site export, writes to stdout by default, and accepts `--out <file>` (parent directories are created); with no paths it exports `data/reports`. CSV always includes the column header; JSONL writes one flat record per line.
- `sweep` runs a matrix of comma-separated `--models` against one runtime endpoint, warming up each model once (unless `--skip-warmup`), writing `<id>.json` per successful model into `--out <dir>` (default: current directory), and printing a comparison table. It continues when a model fails and exits non-zero if any model failed. Options: `--runtime`, `--base-url`, `--profiles`, `--repeats`, `--context-tokens`, `--reporter`, `--notes`, `--force`, `--skip-warmup`.

## Share your report

```bash
fieldllm submit <id>.json
```

`submit` validates the report locally, forks `manustik/fieldllm` if needed, creates a `report/<id>` branch, pushes `data/reports/<id>.json` and opens a pull request with a summary table of your measurements. It requires the GitHub CLI (`gh`) authenticated (`gh auth login`). Options:

- `--dry-run` — validate the report and print the planned PR without calling GitHub.
- `--repo <owner/name>` — target repository (default `manustik/fieldllm`).

Reports are plain JSON files validated by CI and published under CC BY 4.0. The maintainer reviews and approves every PR before merge. Only submit measurements from a machine you actually ran. You can also copy the file to `data/reports/<id>.json` in a fork and open a pull request manually.

## Links

- Repository and dataset: <https://github.com/manustik/fieldllm>
- Live site: <https://manustik.github.io/fieldllm/>
- Methodology, privacy and limitations: <https://manustik.github.io/fieldllm/methodology/>
- Contributing: <https://github.com/manustik/fieldllm/blob/main/CONTRIBUTING.md>
- Security policy: <https://github.com/manustik/fieldllm/blob/main/SECURITY.md>

## License

MIT
