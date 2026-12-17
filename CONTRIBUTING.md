# Contributing to fieldllm

Thanks for helping build an open, measured dataset for local LLMs. There are two main ways to contribute: **submit a field report** from your machine, or **improve the code and site**.

## Submitting a field report

1. Install and run the CLI:

   ```bash
   npm install -g fieldllm
   fieldllm detect
   fieldllm bench --reporter your-handle
   ```

2. `fieldllm bench` writes `<id>.json` in the current directory.
3. Copy it into `data/reports/`:

   ```bash
   cp <id>.json data/reports/<id>.json
   ```

   The file name must match the report's `id` field.
4. Validate it:

   ```bash
   pnpm install
   pnpm build
   pnpm validate:data
   ```

   (Or directly: `fieldllm validate data/reports --field-only`.)
5. Open a pull request. CI runs the same validation and builds the site.

Rules for reports:

- Only submit measurements from a machine you actually ran. Do not edit numbers by hand.
- One report per run. If hardware, runtime, model, quantization or notable settings change, create a new report.
- Do not edit or delete other people's reports. Open an issue if something looks wrong.
- Keep `notes` short and factual (runtime flags, unusual conditions). Do not put personal data in `reporter` or `notes`.
- Reports with `source: "example"` are not accepted in `data/reports/` (CI enforces `--field-only`).

## Development

Requirements: Node.js 20+, pnpm 10+.

```bash
pnpm install
pnpm build      # builds @fieldllm/core, fieldllm CLI and the Astro site
pnpm test       # vitest suites for core and CLI
pnpm check      # build + tests + validate data/reports and data/examples
```

Useful commands:

```bash
node packages/cli/dist/index.js --help
node packages/cli/dist/index.js detect
node packages/cli/dist/index.js bench --profiles short-chat --repeats 1
pnpm dev:site                                  # http://localhost:4321
FIELDLLM_INCLUDE_EXAMPLES=1 pnpm build:site    # preview the site with the synthetic example
pnpm schema                                    # regenerate schema/report.schema.json
```

### Project structure

- `packages/core` — Zod report schema, workload profile definitions, verdict rules, semantic validation, JSON Schema output. Shared by the CLI and the site.
- `packages/cli` — the `fieldllm` binary: argv parsing, hardware detection (`hardware.ts`), runtime probing (`runtimes.ts`), prompt builder (`prompts.ts`), measurement (`bench.ts`), report building (`report.ts`) and validation (`validate.ts`).
- `site/` — Astro static site. Reads `data/reports/*.json` at build time, validates each file with `@fieldllm/core`, renders the filterable table, report detail pages and methodology page.
- `data/reports/` — field reports; `data/examples/` — synthetic examples.

### Design rules

- **Measurements are facts; verdicts are rules.** Never store verdicts in reports. If thresholds change, update `packages/core/src/verdicts.ts` and the methodology page together.
- **Schema changes need a migration story.** `schemaVersion` is currently `1`. Adding optional fields is fine; breaking changes require bumping `SCHEMA_VERSION` and handling old reports in the site (or a migration script in `scripts/`).
- **No fabricated data.** Examples must live in `data/examples/` and carry `source: "example"`. Do not add synthetic reports to `data/reports/`.
- **Privacy by default.** Do not add fields that could identify a person or machine (hostnames, usernames, IPs, prompts, outputs, keys). `reporter` stays optional.
- **CLI stdout is data.** `fieldllm bench --out -` must keep stdout as pure JSON; progress and logs go to stderr.
- **Zero heavy CLI dependencies.** The CLI only depends on `@fieldllm/core` and Node's standard library; keep it installable with a fast `npm install -g`.

### Making changes

1. Open an issue or discussion for non-trivial changes (new profile, schema change, new runtime) so the measurement design can be agreed on first.
2. Create a branch and keep pull requests focused.
3. Add or update tests. Measurement math and prompt generation live in `packages/cli/src/bench.ts` and `packages/cli/src/prompts.ts`; the mock OpenAI-compatible server in `packages/cli/test/cli.test.ts` is the place for end-to-end measurement tests.
4. Make sure `pnpm check` passes and include a short note about what you measured or verified.
5. Pull requests to `main` require green CI. Do not push directly to `main`.

### Adding a workload profile

Touch points:

- `PROFILE_IDS` and `profileResultSchema` in `packages/core/src/schema.ts`
- `PROFILES` and `DEFAULT_PROFILE_IDS` in `packages/core/src/profiles.ts`
- Verdict logic and thresholds in `packages/core/src/verdicts.ts`
- `buildPrompt` in `packages/cli/src/prompts.ts` (keep it deterministic)
- The methodology page and, if useful, a new example report
- Tests and docs

## License

By contributing, you agree that code contributions are licensed under MIT and data contributions under CC BY 4.0.
