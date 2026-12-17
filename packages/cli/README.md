# fieldllm

**Field reports for local LLMs.** Run a one-command workload benchmark against your local model and share a reproducible report.

`fieldllm` measures two workloads against an OpenAI-compatible local runtime (Ollama, LM Studio, llama.cpp server, vLLM…):

- `short-chat` — ~256 prompt tokens, up to 128 output tokens (3 runs). Answers: does everyday chat feel smooth?
- `long-context` — ~8,192 prompt tokens, up to 64 output tokens (1 run). Answers: is long-context RAG / coding-agent use viable, or does prefill collapse?

It reports **TTFT**, **prefill tok/s**, **decode tok/s**, token counts and a verdict per profile — no single composite score hiding the trade-offs.

## Install

```bash
npm install -g fieldllm
```

Requires Node.js 20+ and a local runtime exposing OpenAI-compatible `/v1/models` and `/v1/chat/completions`.

## Usage

```bash
fieldllm detect      # detected hardware + reachable local runtimes
fieldllm bench       # measure the loaded model and write <id>.json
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

> For the `long-context` profile with Ollama, make sure the server context window is at least 8k tokens (for example start Ollama with `OLLAMA_CONTEXT_LENGTH=8192`) and record it in `--notes`; otherwise Ollama truncates the prompt and the report will show fewer prompt tokens than expected.

## Share your report

Reports are plain JSON files validated by CI and published under CC BY 4.0. Copy the generated file to `data/reports/<id>.json` in the repository and open a pull request. Only submit measurements from a machine you actually ran.

## Links

- Repository and dataset: <https://github.com/manustik/fieldllm>
- Methodology, privacy and limitations: <https://manustik.github.io/fieldllm/methodology/>

## License

MIT
