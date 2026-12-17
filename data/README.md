# Data

This directory holds the public field-report dataset.

- `reports/` — real, community-submitted field reports (`source: "field"`). One report per file, named `<id>.json`, where `<id>` matches the `id` field inside the report.
- `examples/` — synthetic examples used in docs and tests (`source: "example"`). Never counted in the site's dataset.

The JSON Schema lives at [`schema/report.schema.json`](../schema/report.schema.json) and is generated from the same Zod schema the CLI and site use (`pnpm schema`).

## Contributing a report

1. Run `fieldllm bench` on your machine. It writes `<id>.json`.
2. Copy that file to `data/reports/<id>.json`.
3. Run `pnpm validate:data` (or `fieldllm validate data/reports --field-only`) to check it.
4. Open a pull request. CI validates the report again.

Guidelines:

- Only submit measurements from a machine you actually ran. Do not edit numbers by hand.
- One report per file and per run; if you change hardware, runtime, model, quantization or notable settings, create a new report.
- Do not edit or delete other people's reports. If a report is wrong, open an issue.
- Keep `notes` short and factual (runtime flags, unusual conditions). Do not include personal data in `reporter` or `notes`.
- Reports with `source: "example"` are rejected in `data/reports/` by CI.

## License

Data in `data/` is published under [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). Code in this repository is MIT-licensed.
