# fieldllm

**Field reports for local LLMs.** Crowdsourced, workload-based benchmarks that answer: _will this model actually run well on my machine?_

[Live site](https://manustik.github.io/fieldllm/) · [Repository](https://github.com/manustik/fieldllm) · [Methodology](https://manustik.github.io/fieldllm/methodology/)

> Status: early MVP. The CLI, schema, dataset pipeline and static site work; the first real field reports are being collected.

## Why not another leaderboard?

Most local-LLM benchmarks give you one composite score from a short prompt. That hides the two things people actually run into:

- **Long context is a different workload.** RAG and coding agents send thousands of tokens before the model replies. What matters there is prefill speed and time to first token — and that is exactly where CPU offload and small GPUs collapse.
- **The runtime matters as much as the GPU.** The same model on the same card behaves differently on Ollama, llama.cpp server, LM Studio or vLLM. Reports record the runtime and version.

`fieldllm` measures two workload profiles, stores raw runs with provenance, and shows a verdict per profile instead of a single number:

| Profile | Prompt | Output | Answers |
| --- | --- | --- | --- |
| `short-chat` | ~256 tokens | up to 128 tokens | Does everyday chat feel smooth? |
| `long-context` | ~8,192 tokens | up to 64 tokens | Is 8k-context RAG / coding-agent use viable, or does prefill collapse? |

See the [methodology](site/src/pages/methodology.astro) for metric definitions, verdict thresholds, privacy and limitations.

## Quick start

Requirements: Node.js 20+ and a local OpenAI-compatible runtime (Ollama, LM Studio, llama.cpp server, vLLM, or any other server exposing `/v1/chat/completions` and `/v1/models`).

> The npm package is not published yet. Until the first release, run the CLI from source (see [Run from source](#run-from-source)).

```bash
npm install -g fieldllm   # after the first npm release
fieldllm detect
fieldllm bench
```

`fieldllm bench` writes a reproducible `<id>.json` report into the current directory. Example with explicit options:

```bash
fieldllm bench \
  --runtime ollama \
  --model llama3.2:3b \
  --profiles short-chat,long-context \
  --reporter your-handle \
  --out ./reports/
```

Useful flags:

| Flag | Description |
| --- | --- |
| `--runtime <name>` | `ollama`, `lm-studio`, `llama-cpp`, `vllm`, `mlx`, `openai-compatible` |
| `--base-url <url>` | Explicit OpenAI-compatible base URL, e.g. `http://127.0.0.1:11434/v1` |
| `--model <id>` | Model id (defaults to the only loaded model) |
| `--profiles <list>` | `short-chat`, `long-context` or `all` (default: both) |
| `--repeats <n>` | Override repeats per profile |
| `--context-tokens <n>` | Override the target prompt size of `long-context` (useful on CPU) |
| `--out <file\|dir\|->` | Output path; `-` prints the report JSON to stdout |
| `--skip-warmup` | Skip the untimed warm-up request |
| `--force` | Overwrite an existing `--out` file |

On CPU only? Start with the short profile and a small model:

```bash
ollama pull llama3.2:1b
fieldllm bench --profiles short-chat --repeats 1
```

> **Ollama and the `long-context` profile:** Ollama's default context window may be smaller than 8k tokens, which can truncate the prompt. Raise it before benchmarking (for example start Ollama with `OLLAMA_CONTEXT_LENGTH=8192`, or create a model with `num_ctx` 8192) and mention it in `--notes`.

Other commands:

```bash
fieldllm profiles                 # list workload profiles
fieldllm validate data/reports    # validate report files or directories
fieldllm schema --out schema.json # JSON Schema for report files
fieldllm --help
```

### Run from source

```bash
pnpm install
pnpm build
node packages/cli/dist/index.js detect
node packages/cli/dist/index.js bench --profiles short-chat --repeats 1
pnpm dev:site                     # Astro dev server on http://localhost:4321
```

`FIELDLLM_INCLUDE_EXAMPLES=1 pnpm build:site` includes the synthetic example report while developing the site; production builds only read `data/reports/`.

## Share a field report

1. Run `fieldllm bench` on the machine you want to report.
2. Copy the generated JSON to `data/reports/<id>.json` (the file name must match the report `id`).
3. Run `pnpm validate:data` (or `fieldllm validate data/reports --field-only`).
4. Open a pull request. CI validates the report and the site picks it up on merge.

Only submit measurements you actually ran. One report per run; do not hand-edit numbers. Reports with `source: "example"` are rejected in `data/reports/` by CI.

See [data/README.md](data/README.md) and [CONTRIBUTING.md](CONTRIBUTING.md) for details.

## What gets collected

A report contains: OS name/version, CPU architecture/model, logical cores, RAM, GPU name(s) with optional VRAM/driver/backend, runtime name and version, model id and metadata, profile settings, raw per-run metrics, an optional reporter handle and optional notes.

It does **not** contain: hostname, username, IP address, prompts, model outputs, API keys or files. Reports are plain JSON files reviewed in Git and published under CC BY 4.0.

## Repository layout

```
packages/core   Shared Zod schema, workload profiles, verdict rules, JSON Schema generator
packages/cli    The `fieldllm` CLI (detect, bench, validate, profiles, schema)
site/           Static Astro site generated from data/reports at build time
data/reports/   Community field reports (one JSON file per report, named <id>.json)
data/examples/  Synthetic examples for docs and tests
schema/         Generated JSON Schema for report files
```

Checks run in CI and locally with `pnpm check`:

```bash
pnpm build            # core + CLI + site
pnpm test             # unit + integration tests (mock OpenAI-compatible server)
pnpm validate:data    # data/reports must be valid field reports
pnpm validate:examples
```

## Roadmap

- More workload profiles (e.g. multi-turn agent loop, RAG-style prompt with instructions buried in the middle).
- More runtimes and native usage parsing (LM Studio, llama.cpp server, MLX, vLLM).
- `fieldllm submit` to open a dataset PR directly with `gh`.
- Estimator fallback pages ("can I run X on Y?") when no measured report exists yet.
- Thin GitHub Pages deploy workflow and an open data export (SQLite/Parquet).
- Spanish documentation.

## License

- Code: [MIT](LICENSE)
- Data in `data/`: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
