# Launch kit

Ready-to-post drafts and a checklist for sharing fieldllm with developer and local-LLM communities. Post from your own account, disclose that you maintain the project, follow each community's rules, and reply to feedback. Do not ask for upvotes or stars.

## Before posting

- [ ] Release `v0.2.0` is published on GitHub and `fieldllm@0.2.0` is live on npm (`npm view fieldllm version --prefer-online`).
- [ ] Live site loads <https://manustik.github.io/fieldllm/> and shows at least one field report.
- [ ] Good first issues exist and are labeled (`good first issue`, `help wanted`, `documentation`).
- [ ] Discussions are enabled: <https://github.com/manustik/fieldllm/discussions>
- [ ] You have 30–60 minutes after posting to answer comments and questions.

Assets: `docs/banner.svg` (banner), `docs/screenshot.jpg` (site screenshot).

## Links

| Where | URL |
| --- | --- |
| Site | https://manustik.github.io/fieldllm/ |
| Methodology | https://manustik.github.io/fieldllm/methodology/ |
| GitHub | https://github.com/manustik/fieldllm |
| npm | https://www.npmjs.com/package/fieldllm |
| Show HN submit | https://news.ycombinator.com/submit |
| r/LocalLLaMA submit | https://www.reddit.com/r/LocalLLaMA/submit |
| r/LocalLLM submit | https://www.reddit.com/r/LocalLLM/submit |
| r/selfhosted submit | https://www.reddit.com/r/selfhosted/submit |

## Hacker News — Show HN

**Title (≤ 80 chars):**

> Show HN: Fieldllm – Workload-based benchmarks for local LLMs from real machines

**Body:**

> Hi HN, I built fieldllm because most local-LLM benchmarks give you one composite score from a short prompt, and that hides the thing I actually run into: long context. Sending 8k tokens to a local model is a different workload from a short chat — prefill speed and time to first token decide whether RAG or a coding agent is usable, and that is where small GPUs and CPU offload collapse.
>
> fieldllm runs two workloads against your existing local runtime (Ollama, LM Studio, llama.cpp server, vLLM or any OpenAI-compatible endpoint): `short-chat` (~256 prompt tokens, up to 128 output, 3 runs) and `long-context` (~8,192 prompt tokens, up to 64 output, 1 run). It records TTFT, effective prefill, decode tok/s, token counts, runtime version and every raw run, then derives a verdict per profile instead of a single number.
>
> Reports are plain JSON files in a Git repo (CC BY 4.0) and the site is a static build from them: https://manustik.github.io/fieldllm/. `fieldllm bench` on your machine, then `fieldllm submit report.json` validates the report and opens a PR with the GitHub CLI — no git clone needed. The first report is a CPU-only i5-12400 running llama3.2:1b: short chat is usable (~12 tok/s), 8k context takes ~53 s to first token, so it is sluggish.
>
> Two implementation details I had fun with: prompts are cache-busted per run (a session nonce + variant at the start), because otherwise Ollama/llama.cpp prompt caching reuses the KV cache between identical repeats and reports absurd prefill numbers. And the repository is set up so external PRs need the maintainer's review, workflows are pinned and least-privilege, and CI fails if a published package adds lifecycle scripts or dependencies outside an allowlist.
>
> I would love feedback on the methodology and on which workloads to add next (multi-turn agent loop? RAG with instructions buried mid-context?). And if you have a GPU or an old laptop, your machine's report would be genuinely useful data.

## Reddit — r/LocalLLaMA

**Title:**

> I built an open dataset of local LLM benchmarks by workload (short chat + 8k long context): would love your machine's numbers

**Body:**

> Hey r/LocalLLaMA,
>
> I keep seeing "will it run?" questions answered with a single tokens/sec number from a tiny prompt. In practice my local models feel fine for short chat and then fall apart when I give them real context, so I built a small open-source tool + dataset to measure that properly.
>
> **fieldllm** runs two workloads against whatever you already have running (Ollama, LM Studio, llama.cpp server, vLLM, any OpenAI-compatible endpoint):
> - `short-chat`: ~256 prompt tokens, up to 128 output tokens, 3 runs
> - `long-context`: ~8,192 prompt tokens, up to 64 output tokens, 1 run
>
> It records TTFT, effective prefill tok/s, decode tok/s, prompt/output tokens, runtime and version, model/quant metadata and the raw runs, then gives each profile its own verdict (Smooth / Usable / Sluggish / Not recommended) instead of one composite score. Prompts are cache-busted per run so prompt caching cannot inflate prefill.
>
> Everything is open: site https://manustik.github.io/fieldllm/, repo https://github.com/manustik/fieldllm, npm `fieldllm`. Reports are plain JSON files (CC BY 4.0) and are posted as pull requests; the maintainer (me) reviews them before merge.
>
> **How to contribute a number** (about 5 minutes, no coding, no clone):
> ```bash
> npm install -g fieldllm
> fieldllm detect
> fieldllm bench            # add --profiles short-chat --repeats 1 on CPU-only
> fieldllm submit <id>.json # requires gh auth login
> ```
>
> First report is a CPU-only i5-12400 with llama3.2:1b (short chat Usable ~12 tok/s; 8k context Sluggish, ~53 s TTFT). I know the dataset is tiny right now — that is exactly why I am posting. Any GPU, Mac, Steam Deck or old Xeon is welcome. I am also very open to methodology criticism: are the verdict thresholds sensible, and which workload should come next?
>
> Ollama note: start it with `OLLAMA_CONTEXT_LENGTH=8192` before the `long-context` profile, or it may truncate the prompt, and mention it in `--notes`.

## Reddit — r/selfhosted

**Title:**

> fieldllm: open, self-hosted-friendly field reports for local LLMs (what actually runs well on your own hardware)

**Body:**

> Sharing a small project for people running models on their own hardware. fieldllm measures two real workloads against your local runtime (Ollama, LM Studio, llama.cpp server, vLLM or any OpenAI-compatible endpoint):
>
> - short chat (~256 prompt tokens, up to 128 output)
> - long context (~8k prompt tokens, up to 64 output)
>
> It records TTFT, prefill and decode tok/s, runtime version and raw runs, then the dataset is published as open JSON (CC BY 4.0) on a static site: https://manustik.github.io/fieldllm/. No accounts, no telemetry, no backend.
>
> If you have a homelab box, a mini PC or an old workstation: `npm install -g fieldllm`, run `fieldllm bench`, then `fieldllm submit <id>.json` to open a pull request with your result. Every PR is reviewed by me before merge; CI validates the data. More context, methodology and the repo are linked from the site. Feedback welcome — especially on which runtimes or workloads to support next.

## Reddit — r/LocalLLM (optional)

Use the r/LocalLLaMA body with a shorter title:

> Open dataset of workload-based local LLM benchmarks — short chat and 8k long context, with one-command PR submission

## X / Bluesky / Mastodon (short post)

> Most local LLM benchmarks give you one score from a short prompt. That hides long context.
>
> I built fieldllm: two workloads, real measurements, a verdict per profile, open data.
>
> `fieldllm bench` → `fieldllm submit report.json` → PR. No clone needed.
>
> https://manustik.github.io/fieldllm/
>
> (First report: llama3.2:1b on a CPU-only i5-12400 — short chat usable, 8k context takes 53 s to first token. Your machine would be much more interesting.)

Attach `docs/banner.svg` or `docs/screenshot.jpg` if the platform allows images.

## Spanish-speaking communities (optional)

> **Título:** Benchmark abierto de LLMs locales por carga de trabajo (chat corto + contexto de 8k): tu máquina cuenta
>
> La mayoría de benchmarks dan una puntuación única con un prompt corto y esconden lo importante: el contexto largo. He montado **fieldllm**, una herramienta y un conjunto de datos abiertos que miden dos cargas sobre tu runtime local (Ollama, LM Studio, llama.cpp, vLLM o cualquier endpoint compatible con OpenAI): `short-chat` (~256 tokens de prompt) y `long-context` (~8.192 tokens). Registra TTFT, prefill, decode tok/s, versión del runtime y todos los runs crudos, y da un veredicto por perfil en vez de un número único.
>
> Web: https://manustik.github.io/fieldllm/ · Repo: https://github.com/manustik/fieldllm · npm: `fieldllm`
>
> Para aportar tu máquina: `npm install -g fieldllm`, `fieldllm bench` y `fieldllm submit <id>.json` (abre la PR con `gh`, sin clonar el repo). Datos abiertos CC BY 4.0, sin cuentas ni telemetría. Primer informe: i5-12400 solo CPU con llama3.2:1b (chat corto usable, 8k tardando ~53 s hasta el primer token). Se agradecen críticas a la metodología y sugerencias de cargas de trabajo.

## Etiquette and follow-up

- Post on weekdays (for HN, Tuesday–Thursday morning US Pacific tends to get more attention). Submit HN, then wait before crossposting; answer comments there first.
- In every post, disclose that you are the maintainer. Avoid asking for stars or upvotes; ask for measurements, methodology feedback and contributions.
- Reply to methodology criticism with data or an opened issue; link follow-up issues in the thread.
- Triage issues and PRs quickly during launch week. Label new good first issues as they appear.
- Check each community's self-promotion rules; if a subreddit requires prior participation or moderator approval, follow it.
