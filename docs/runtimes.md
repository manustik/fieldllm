# Runtime recipes

Getting comparable `fieldllm` reports depends on making the runtime accept the `long-context` prompt (~8k tokens) without silently truncating it. This page collects copy-paste setup recipes and common pitfalls for the supported local runtimes.

Snippets assume the default endpoints that `fieldllm detect` and `fieldllm bench` probe. If you use a different host or port, pass `--base-url http://127.0.0.1:<port>/v1`.

> **Verified with:** command syntax was checked on 2026-12-21 against the upstream documentation for each runtime. Only Ollama has real field reports in [`data/reports/`](../data/reports/) produced from this repository; the LM Studio, llama.cpp server and vLLM recipes are documentation recipes, not benchmark results. No example numbers below are invented benchmark scores.

## Ollama

Pull a small model and start Ollama with an 8k context window so the `long-context` prompt is not truncated:

```bash
ollama pull llama3.2:1b
# Linux / macOS: set the context length for the server process
OLLAMA_CONTEXT_LENGTH=8192 ollama serve
```

PowerShell:

```powershell
ollama pull llama3.2:1b
$env:OLLAMA_CONTEXT_LENGTH = "8192"
ollama serve
```

Then benchmark in another terminal:

```bash
fieldllm bench --runtime ollama --model llama3.2:1b --notes "Ollama <version>, OLLAMA_CONTEXT_LENGTH=8192"
```

Check your version with `ollama --version` and put it in `--notes`. If `OLLAMA_CONTEXT_LENGTH` is set on an already running server or service, restart the server so it picks up the new value.

**Alternative: a model with `num_ctx` baked in.**

```text
FROM llama3.2:1b
PARAMETER num_ctx 8192
```

Save it as `Modelfile`, then:

```bash
ollama create llama3.2-8k -f Modelfile
fieldllm bench --runtime ollama --model llama3.2-8k --notes "Ollama <version>, num_ctx=8192"
```

**What to expect for the prompt count:** the `long-context` profile targets ~8,192 prompt tokens, and the tokenizer may put the reported count near that target (roughly 8.1k-8.2k for many models). If the report's `promptTokensMedian` is far below it, the prompt was truncated. For example, the real CPU report [`2026-12-17-intel-uhd-graphics-730-llama3-2-1b-ollama-2aba.json`](../data/reports/2026-12-17-intel-uhd-graphics-730-llama3-2-1b-ollama-2aba.json) recorded 6,583 prompt tokens for the 8k profile, which is why `fieldllm bench` prints a warning when the reported prompt tokens are far below the target. Raise the context window (or lower `--context-tokens`) if you see that warning.

## LM Studio

1. Install LM Studio and download a model in the app.
2. Start the local server: open the **Developer** tab and click **Start Server** (default port `1234`), or run `lms server start` if the `lms` CLI is on your PATH.
3. Load a model (from the GUI or with `lms load <model>`), and check the model id shown in LM Studio or at `http://127.0.0.1:1234/v1/models`.
4. Benchmark it with the runtime name `lm-studio`:

```bash
fieldllm detect
fieldllm bench --runtime lm-studio --model <model-id> --notes "LM Studio <version>"
```

The default OpenAI-compatible endpoint is `http://127.0.0.1:1234/v1`. When available, `fieldllm` also reads model metadata (`arch` as family and `quantization`) from LM Studio's native `GET /api/v0/models` endpoint; if that endpoint is missing or returns an unexpected response, metadata falls back to the model id.

## llama.cpp server

Build or install `llama-server` from the llama.cpp project, then start it with enough context for the 8k prompt plus output and chat-template tokens (for example 16k):

```bash
llama-server \
  -m ./models/llama-3.2-3b-instruct-q4_k_m.gguf \
  --host 127.0.0.1 \
  --port 8080 \
  -c 16384
```

The default OpenAI-compatible endpoint is `http://127.0.0.1:8080/v1`. `fieldllm` reads the server build from `/props` (`build_info`) when available. Ask `/v1/models` (or the server startup output) for the model id, then benchmark:

```bash
fieldllm bench --runtime llama-cpp --model <model-id> --notes "llama-server -c 16384, <build/version>"
```

`-c` is an alias for `--ctx-size`. An 8,192-token context may be just barely too small once the profile's output budget and chat template are added, which is why the example uses 16,384.

## vLLM

Start vLLM's OpenAI-compatible server and make sure the model's maximum context length is at least as large as your prompt plus output budget:

```bash
vllm serve <model> --host 127.0.0.1 --port 8000 --max-model-len 16384
```

The default endpoint is `http://127.0.0.1:8000/v1`. `fieldllm` reads the vLLM version from `/version` when available. Use the served model name from `/v1/models`:

```bash
fieldllm bench --runtime vllm --model <model-id> --notes "vLLM <version>, --max-model-len 16384"
```

If the model natively supports a smaller context window, lower `--context-tokens` (and record it in `--notes`) instead of forcing a larger `--max-model-len`.

## Common pitfalls

- **Prompt truncation:** `fieldllm bench` warns when reported prompt tokens are far below the profile target. Check `promptTokensMedian` / per-run prompt tokens in the report and raise the runtime context window (`OLLAMA_CONTEXT_LENGTH`, `num_ctx`, `-c` / `--ctx-size`, `--max-model-len`) or use `--context-tokens` with a smaller target. Record what you changed in `--notes`.
- **Model not loaded or multiple models:** if the runtime exposes more than one model, or does not default to the one you want, pass `--model <id>`. Load/pull the model first; empty model lists usually mean the server is running but has no model available.
- **Port already in use or a different host:** move the server to another port and pass `--base-url http://127.0.0.1:<port>/v1`. `fieldllm detect` only probes default ports.
- **`stream_options` rejected:** some OpenAI-compatible servers reject `stream_options`. The CLI retries without it automatically; when the API omits usage, token counts are estimated (`usageSource` reflects that), so metrics are less exact.
- **URL shape:** `--base-url` must point at the OpenAI-compatible root ending in `/v1` (trailing slashes are trimmed), not at `/v1/chat/completions`.
- **Server started before changing settings:** restart the server after changing context-length environment variables or service unit settings, then run `fieldllm detect` again.
