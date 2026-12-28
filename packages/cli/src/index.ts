#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  DEFAULT_PROFILE_IDS,
  PROFILES,
  PROFILE_IDS,
  isProfileId,
  reportJsonSchema,
  verdictForProfile,
  type ModelInfo,
  type ProfileId,
  type ProfileResult,
  type Report,
  type RuntimeInfo,
} from "fieldllm-core";
import { benchProfile, promptTruncationWarning, warmupModel } from "./bench.js";
import {
  buildComparisonRow,
  filterAndSortComparisonRows,
  formatComparisonCsv,
  formatComparisonJson,
  formatComparisonMarkdown,
  formatComparisonTable,
  loadReportsFromPaths,
} from "./compare.js";
import { detectHardware } from "./hardware.js";
import {
  bold,
  dim,
  formatMs,
  formatNumber,
  formatTokPerSec,
  green,
  red,
  verdictColor,
  yellow,
} from "./output.js";
import { buildReport } from "./report.js";
import {
  RUNTIME_CANDIDATES,
  detectRuntimes,
  fetchRuntimeModelMeta,
  mergeModelMeta,
  resolveRuntime,
  resolveTarget,
} from "./runtimes.js";
import { DEFAULT_SUBMIT_REPO, submitReportFile } from "./submit.js";
import { buildSweepSummary, runSweep } from "./sweep.js";
import { buildExportOutput, parseExportFormat } from "./export.js";
import { runDoctor } from "./doctor.js";
import { validatePaths } from "./validate.js";

const BOOLEAN_FLAGS = new Set([
  "help",
  "version",
  "json",
  "markdown",
  "field-only",
  "skip-warmup",
  "skip-existing",
  "force",
  "dry-run",
  "csv",
]);

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] as string;
    if (token === "--") {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (token === "-h") {
      flags.help = true;
      continue;
    }
    if (token === "-v") {
      flags.version = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
        continue;
      }
      const key = token.slice(2);
      const next = argv[index + 1];
      if (!BOOLEAN_FLAGS.has(key) && next !== undefined && (next === "-" || !next.startsWith("-"))) {
        flags[key] = next;
        index += 1;
      } else {
        flags[key] = true;
      }
      continue;
    }
    positionals.push(token);
  }

  return { positionals, flags };
}

function stringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const value = flags[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function positiveIntFlag(flags: Record<string, string | boolean>, key: string): number | undefined {
  const raw = stringFlag(flags, key);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`--${key} must be a positive integer`);
  }
  return value;
}

function readVersion(): string {
  try {
    const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    return (JSON.parse(raw) as { version?: string }).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function helpText(): string {
  return `fieldllm v${readVersion()} — field reports for local LLMs

Usage:
  fieldllm detect [--json]
      Show detected hardware and reachable local runtimes.

  fieldllm doctor [--json] [--runtime <name>] [--base-url <url>] [--model <id>]
      Diagnose hardware, local runtime reachability, loaded models and context window.
      Exits 0 when ready to benchmark, 1 when a runtime/model/context check needs attention.

  fieldllm profiles
      List benchmark workload profiles.

  fieldllm bench [options]
      Measure a local model and write a reproducible report JSON.
      --runtime <name>       ollama | lm-studio | llama-cpp | vllm | mlx | openai-compatible
      --base-url <url>       OpenAI-compatible base URL, e.g. http://127.0.0.1:11434/v1
      --model <id>           Model id to benchmark (defaults to the only loaded model)
      --profiles <list>      Comma-separated: short-chat,long-context (default: both)
      --repeats <n>          Override repeats per profile
      --context-tokens <n>   Override target prompt tokens for long-context
      --reporter <handle>    Optional name/handle to include in the report
      --notes <text>         Optional free-form note (max 2000 characters)
      --out <file|dir|->     Where to write the report (default: ./<id>.json; "-" prints JSON to stdout)
      --force                Overwrite an existing --out file
      --skip-warmup          Skip the untimed warm-up request

  fieldllm validate [paths...] [--field-only]
      Validate report files or directories (default: data/reports).

  fieldllm submit <report.json> [--repo <owner/name>] [--dry-run]
      Open a pull request adding the report to data/reports/ using the GitHub CLI (gh).
      Fork contributors get a fork and a cross-repository PR; the maintainer opens a branch + PR directly.
      --repo <owner/name>    Target repository (default: manustik/fieldllm)
      --dry-run              Validate the report and print the planned PR without calling GitHub

  fieldllm compare <report.json|dir> [...] [--json|--markdown|--csv] [--filter <text>] [--sort <field>]
      Compare local reports side by side (verdicts, TTFT, prefill, decode, hardware/model/runtime).
      --markdown             Print a Markdown table for issues, pull requests and discussions
      --json                 Print the comparison as JSON
      --csv                  Print the filtered/sorted comparison as CSV
      --filter <text>        Case-insensitive filter over device, model, runtime, reporter and verdicts
      --sort <field>         Sort by date, device, model, runtime, reportId or reporter

  fieldllm export [paths...] [--format <csv|jsonl>] [--out <file>]
      Export report files or directories offline as a flat CSV or JSONL table (default: data/reports).
      --format <csv|jsonl>   Output format (default: csv)
      --out <file|->         Write to a file instead of stdout ("-" prints to stdout)

  fieldllm sweep [options]
      Benchmark several models on one runtime endpoint and write one report per model.
      --models <list>        Comma-separated model ids (default: --model or the only loaded model)
      --runtime <name>       ollama | lm-studio | llama-cpp | vllm | mlx | openai-compatible
      --base-url <url>       OpenAI-compatible base URL, e.g. http://127.0.0.1:11434/v1
      --profiles <list>      Comma-separated: short-chat,long-context (default: both)
      --repeats <n>          Override repeats per profile
      --context-tokens <n>   Override target prompt tokens for long-context
      --reporter <handle>    Optional name/handle to include in every report
      --notes <text>         Optional free-form note (max 2000 characters) for every report
      --out <dir>            Directory for report files (default: current directory)
      --force                Overwrite existing report files
      --skip-existing        Skip models that already have a report for this runtime in --out
      --skip-warmup          Skip the untimed warm-up request for each model
      --json                 Print a machine-readable JSON summary to stdout

  fieldllm schema [--out <file>]
      Print the JSON Schema for report files.

  fieldllm --version | --help
`;
}

async function cmdDetect(flags: Record<string, string | boolean>): Promise<number> {
  const [hardware, runtimes] = await Promise.all([detectHardware(), detectRuntimes()]);

  if (flags.json === true) {
    process.stdout.write(`${JSON.stringify({ hardware, runtimes }, null, 2)}\n`);
    return 0;
  }

  console.log(bold("Hardware"));
  console.log(`  OS       ${hardware.os} ${hardware.osVersion ?? ""} (${hardware.arch})`.trimEnd());
  console.log(`  CPU      ${hardware.cpu.model} · ${hardware.cpu.logicalCores} logical cores`);
  console.log(`  RAM      ${hardware.ramGb} GB`);
  if (hardware.gpus.length === 0) {
    console.log("  GPU      none detected (CPU only)");
  } else {
    for (const gpu of hardware.gpus) {
      const vram = gpu.vramGb != null ? ` · ${gpu.vramGb} GB VRAM` : "";
      console.log(`  GPU      ${gpu.name}${vram}${gpu.backend ? ` · ${gpu.backend}` : ""}`);
    }
  }
  console.log("");
  console.log(bold("Runtimes"));
  if (runtimes.length === 0) {
    console.log("  No local runtime answered.");
    console.log(
      dim(
        `  Tried: ${RUNTIME_CANDIDATES.map((candidate) => `${candidate.name} ${candidate.baseUrl}`).join(", ")}`,
      ),
    );
    console.log(dim("  Start Ollama, LM Studio or llama.cpp server, or pass --base-url <url> to bench."));
  } else {
    for (const runtime of runtimes) {
      console.log(`  ${runtime.name}${runtime.version ? ` ${runtime.version}` : ""} — ${runtime.baseUrl}`);
      console.log(
        dim(`    models: ${runtime.models.length > 0 ? runtime.models.join(", ") : "(none loaded)"}`),
      );
    }
  }
  return 0;
}

async function cmdDoctor(flags: Record<string, string | boolean>): Promise<number> {
  const report = await runDoctor({
    runtime: stringFlag(flags, "runtime"),
    baseUrl: stringFlag(flags, "base-url") ?? stringFlag(flags, "url"),
    model: stringFlag(flags, "model"),
  });
  if (flags.json === true) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report.ready ? 0 : 1;
  }
  console.log(bold(`Airlock doctor - ${report.ready ? green("ready") : yellow("needs attention")}`));
  console.log("");
  console.log(bold("Hardware"));
  console.log(
    `  ${report.hardware.os} ${report.hardware.osVersion ?? ""} (${report.hardware.arch}) - ${report.hardware.cpu.model} - ${report.hardware.ramGb} GB RAM`,
  );
  console.log(
    `  GPU: ${
      report.hardware.gpus.length > 0
        ? report.hardware.gpus
            .map((gpu) => `${gpu.name}${gpu.vramGb != null ? ` (${gpu.vramGb} GB)` : ""}`)
            .join(", ")
        : "none detected (CPU only)"
    }`,
  );
  console.log("");
  console.log(bold("Checks"));
  for (const check of report.checks) {
    const marker =
      check.status === "ok" ? green("ok") : check.status === "warn" ? yellow("warn") : red("error");
    console.log(`  [${marker}] ${check.message}`);
  }
  console.log("");
  console.log(bold("Runtimes"));
  if (report.runtimes.length === 0) {
    console.log("  No local runtime answered.");
  } else {
    for (const runtime of report.runtimes) {
      console.log(
        `  ${runtime.name}${runtime.version ? ` ${runtime.version}` : ""} - ${runtime.baseUrl} (${runtime.models.length} model(s))`,
      );
      if (runtime.selectedModel) console.log(dim(`    model: ${runtime.selectedModel}`));
      if (runtime.contextWindow !== null) {
        console.log(dim(`    context: ${runtime.contextWindow} tokens (${runtime.contextSource})`));
      }
    }
  }
  if (report.recommendations.length > 0) {
    console.log("");
    console.log(bold("Recommendations"));
    for (const recommendation of report.recommendations) console.log(`  - ${recommendation}`);
  }
  return report.ready ? 0 : 1;
}

function cmdProfiles(): number {
  console.log(bold("Workload profiles"));
  for (const profileId of PROFILE_IDS) {
    const profile = PROFILES[profileId];
    console.log("");
    console.log(
      `  ${bold(profile.id.padEnd(14))} ${profile.label} · ~${profile.targetPromptTokens} prompt tokens → up to ${profile.maxOutputTokens} output tokens · default ${profile.defaultRepeats} run(s)`,
    );
    console.log(dim(`  ${profile.description}`));
  }
  return 0;
}

function cmdSchema(flags: Record<string, string | boolean>): number {
  const json = `${JSON.stringify(reportJsonSchema(), null, 2)}\n`;
  const out = stringFlag(flags, "out");
  if (!out || out === "-") {
    process.stdout.write(json);
    return 0;
  }
  const destination = path.resolve(out);
  mkdirSync(path.dirname(destination), { recursive: true });
  writeFileSync(destination, json, "utf8");
  console.error(`Wrote ${destination}`);
  return 0;
}

function cmdValidate(positionals: string[], flags: Record<string, string | boolean>): number {
  const targets = positionals.length > 0 ? positionals : ["data/reports"];
  const fieldOnly = flags["field-only"] === true;
  const outcome = validatePaths(targets, { fieldOnly });

  if (outcome.files === 0) {
    console.log(dim(`No report files found in: ${targets.join(", ")}`));
    return 0;
  }

  for (const result of outcome.results) {
    if (result.errors.length === 0) {
      console.log(`${green("✓")} ${result.file}`);
    } else {
      console.log(`${red("✗")} ${result.file}`);
      for (const error of result.errors) console.log(`    ${red(error)}`);
    }
  }
  console.log("");
  console.log(`Validated ${outcome.valid}/${outcome.files} report file(s).`);
  return outcome.valid === outcome.files ? 0 : 1;
}

async function cmdSubmit(
  positionals: string[],
  flags: Record<string, string | boolean>,
): Promise<number> {
  const file = positionals[0];
  if (!file) {
    throw new Error("Usage: fieldllm submit <report.json> [--repo <owner/name>] [--dry-run]");
  }
  const repo = stringFlag(flags, "repo") ?? DEFAULT_SUBMIT_REPO;
  const dryRun = flags["dry-run"] === true;
  const log = (message: string): void => {
    process.stderr.write(`${dim(`  ${message}`)}\n`);
  };

  const result = await submitReportFile({ filePath: path.resolve(file), repo, dryRun, log });

  if (result.dryRun) {
    console.log(bold("Dry run: report is valid. Nothing was sent to GitHub."));
    console.log(`  repository: ${result.repo}`);
    console.log(`  branch:     ${result.branch}`);
    console.log(`  file:       ${result.filePath}`);
    console.log(`  PR title:   ${result.prTitle}`);
    console.log("");
    console.log(dim("--- PR body ---"));
    console.log(result.prBody);
    return 0;
  }

  console.log(green(`Opened pull request${result.prUrl ? `: ${result.prUrl}` : ""}`));
  console.log(
    dim(
      `  branch ${result.branch} on ${result.fork} → ${result.repo}:main · file ${result.filePath}`,
    ),
  );
  console.log(dim("  The maintainer (@manustik) reviews and approves it. CI runs automatically."));
  return 0;
}

function parseProfileIds(raw: string | undefined): ProfileId[] {
  if (!raw || raw === "all") return [...DEFAULT_PROFILE_IDS];
  const parsed = raw
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => {
      if (!isProfileId(value)) {
        throw new Error(`Unknown profile "${value}". Valid profiles: ${PROFILE_IDS.join(", ")}`);
      }
      return value;
    });
  if (parsed.length === 0) throw new Error("--profiles is empty");
  return Array.from(new Set(parsed));
}

async function cmdCompare(
  positionals: string[],
  flags: Record<string, string | boolean>,
): Promise<number> {
  if (positionals.length === 0) {
    throw new Error("Usage: fieldllm compare <report.json|directory> [...] [--json|--markdown|--csv]");
  }
  if (flags.filter === true) throw new Error("--filter requires a value");
  if (flags.sort === true) throw new Error("--sort requires a value");
  const asJson = flags.json === true;
  const asMarkdown = flags.markdown === true;
  const asCsv = flags.csv === true;
  const selectedFormats = [asJson, asMarkdown, asCsv].filter(Boolean).length;
  if (selectedFormats > 1) throw new Error("Choose only one of --json, --markdown or --csv.");

  const reports = loadReportsFromPaths(positionals);
  const rows = filterAndSortComparisonRows(reports.map(buildComparisonRow), {
    filter: stringFlag(flags, "filter"),
    sort: stringFlag(flags, "sort"),
  });

  if (asJson) {
    process.stdout.write(`${formatComparisonJson(rows)}\n`);
    return 0;
  }
  if (asMarkdown) {
    console.log(formatComparisonMarkdown(rows));
    return 0;
  }
  if (asCsv) {
    process.stdout.write(formatComparisonCsv(rows));
    return 0;
  }
  console.log(formatComparisonTable(rows));
  return 0;
}

function cmdExport(
  positionals: string[],
  flags: Record<string, string | boolean>,
): number {
  const targets = positionals.length > 0 ? positionals : ["data/reports"];
  const format = parseExportFormat(stringFlag(flags, "format"));
  const exported = buildExportOutput(targets, format);
  const out = stringFlag(flags, "out");
  if (out && out !== "-") {
    const destination = path.resolve(out);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, exported.output, "utf8");
    console.error(
      `Exported ${exported.count} report(s) as ${format.toUpperCase()} to ${destination}`,
    );
    return 0;
  }
  process.stdout.write(exported.output);
  return 0;
}

async function cmdSweep(flags: Record<string, string | boolean>): Promise<number> {
  const runtimeFlag = stringFlag(flags, "runtime");
  const baseUrlFlag = stringFlag(flags, "base-url") ?? stringFlag(flags, "url");
  const modelFlag = stringFlag(flags, "model");
  const modelsFlag = stringFlag(flags, "models");
  const outDir = stringFlag(flags, "out") ?? process.cwd();
  const reporter = stringFlag(flags, "reporter") ?? null;
  const notes = stringFlag(flags, "notes") ?? null;
  const skipWarmup = flags["skip-warmup"] === true;
  const skipExisting = flags["skip-existing"] === true;
  const asJson = flags.json === true;
  const force = flags.force === true;
  const repeatsFlag = positiveIntFlag(flags, "repeats");
  const contextTokensFlag = positiveIntFlag(flags, "context-tokens");
  const profileIds = parseProfileIds(stringFlag(flags, "profiles"));

  const [runtimeTarget, hardware] = await Promise.all([
    resolveRuntime({ runtime: runtimeFlag, baseUrl: baseUrlFlag }),
    detectHardware(),
  ]);

  let models: string[];
  if (modelsFlag) {
    models = Array.from(
      new Set(
        modelsFlag
          .split(",")
          .map((value) => value.trim())
          .filter((value) => value.length > 0),
      ),
    );
    if (models.length === 0) throw new Error("--models is empty");
  } else if (modelFlag) {
    models = [modelFlag];
  } else if (runtimeTarget.models.length === 1) {
    models = [runtimeTarget.models[0] as string];
  } else if (runtimeTarget.models.length === 0) {
    throw new Error(
      `No models are available at ${runtimeTarget.baseUrl}. Load or pull at least one model first (for example: ollama pull llama3.2:3b).`,
    );
  } else {
    throw new Error(
      `Multiple models are available at ${runtimeTarget.baseUrl}. Pass --models <id,id,...> to choose. Available: ${runtimeTarget.models.join(", ")}`,
    );
  }

  const gpuText =
    hardware.gpus.length > 0
      ? hardware.gpus
          .map((gpu) => `${gpu.name}${gpu.vramGb != null ? ` (${gpu.vramGb} GB)` : ""}`)
          .join(", ")
      : "CPU only";

  console.error("");
  console.error(
    bold(
      `fieldllm sweep · ${models.length} model(s) on ${runtimeTarget.name}${runtimeTarget.version ? ` ${runtimeTarget.version}` : ""} at ${runtimeTarget.baseUrl}`,
    ),
  );
  console.error(dim(`  hardware: ${gpuText} · RAM ${hardware.ramGb} GB · CPU ${hardware.cpu.model}`));
  console.error(dim(`  writing report(s) to ${path.resolve(outDir)}`));
  for (const model of models) {
    if (runtimeTarget.models.length > 0 && !runtimeTarget.models.includes(model)) {
      console.error(
        yellow(`  warning: "${model}" was not listed by ${runtimeTarget.baseUrl}/models (continuing anyway).`),
      );
    }
  }
  console.error("");

  const progress = (message: string): void => {
    process.stderr.write(`${dim(`  ${message}`)}\n`);
  };

  const outcome = await runSweep({
    baseUrl: runtimeTarget.baseUrl,
    runtime: { name: runtimeTarget.name, version: runtimeTarget.version ?? null },
    hardware,
    models,
    profileIds,
    outDir,
    repeats: repeatsFlag,
    contextTokens: contextTokensFlag,
    reporter,
    notes,
    skipWarmup,
    skipExisting,
    force,
    onProgress: progress,
  });

  for (const result of outcome.results) {
    if (!result.ok) {
      console.error(red(`  failed ${result.model}: ${result.error ?? "unknown error"}`));
      continue;
    }
    for (const profileResult of result.report?.profiles ?? []) {
      const warning = promptTruncationWarning(profileResult);
      if (warning) console.error(yellow(`  warning (${result.model}): ${warning}`));
    }
  }

  if (asJson) {
    process.stdout.write(`${JSON.stringify(buildSweepSummary(outcome), null, 2)}\n`);
  } else if (outcome.reports.length > 0) {
    console.log("");
    console.log(formatComparisonTable(outcome.reports.map(buildComparisonRow)));
    console.log("");
    console.log(green(`Wrote ${outcome.reports.length} report(s) to ${outcome.outDir}`));
    console.log(
      dim("Next: review the reports, then share individual files with `fieldllm submit <file>`."),
    );
  }

  const failed = outcome.results.filter((result) => !result.ok);
  if (failed.length > 0 && !asJson) {
    console.error(yellow(`${failed.length} model(s) failed; see errors above.`));
  }
  return failed.length > 0 ? 1 : 0;
}

async function cmdBench(flags: Record<string, string | boolean>): Promise<number> {
  const runtimeFlag = stringFlag(flags, "runtime");
  const baseUrlFlag = stringFlag(flags, "base-url") ?? stringFlag(flags, "url");
  const modelFlag = stringFlag(flags, "model");
  const outFlag = stringFlag(flags, "out");
  const reporter = stringFlag(flags, "reporter") ?? null;
  const notes = stringFlag(flags, "notes") ?? null;
  const skipWarmup = flags["skip-warmup"] === true;
  const force = flags.force === true;
  const repeatsFlag = positiveIntFlag(flags, "repeats");
  const contextTokensFlag = positiveIntFlag(flags, "context-tokens");

  const profileIds = parseProfileIds(stringFlag(flags, "profiles"));

  const progress = (message: string): void => {
    process.stderr.write(`${dim(`  ${message}`)}\n`);
  };

  const [target, hardware] = await Promise.all([
    resolveTarget({ runtime: runtimeFlag, baseUrl: baseUrlFlag, model: modelFlag }),
    detectHardware(),
  ]);

  const nativeMeta = await fetchRuntimeModelMeta(target.name, target.baseUrl, target.model);
  const model: ModelInfo = {
    id: target.model,
    ...mergeModelMeta(target.model, nativeMeta),
  };

  const gpuText =
    hardware.gpus.length > 0
      ? hardware.gpus
          .map((gpu) => `${gpu.name}${gpu.vramGb != null ? ` (${gpu.vramGb} GB)` : ""}`)
          .join(", ")
      : "CPU only";

  console.error("");
  console.error(bold(`fieldllm · ${model.id} on ${gpuText}`));
  console.error(
    dim(
      `  runtime: ${target.name}${target.version ? ` ${target.version}` : ""} at ${target.baseUrl} · RAM ${hardware.ramGb} GB · CPU ${hardware.cpu.model}`,
    ),
  );
  if (target.models.length > 0 && !target.models.includes(target.model)) {
    console.error(
      yellow(`  warning: "${target.model}" was not listed by ${target.baseUrl}/models (continuing anyway).`),
    );
  }
  console.error("");

  if (!skipWarmup) {
    console.error(dim(`  warming up ${target.model} (loads the model into memory; not recorded)…`));
    const warmup = await warmupModel(target.baseUrl, target.model);
    if (warmup.ok) {
      console.error(dim(`  warm-up ok (${formatMs(warmup.totalMs)})`));
    } else {
      console.error(yellow(`  warm-up failed: ${warmup.error ?? "unknown error"} — continuing`));
    }
    console.error("");
  }

  const results: ProfileResult[] = [];
  for (const profileId of profileIds) {
    const profile = PROFILES[profileId];
    const targetPromptTokens =
      profileId === "long-context" && contextTokensFlag ? contextTokensFlag : profile.targetPromptTokens;
    const repeats = repeatsFlag ?? profile.defaultRepeats;
    console.error(
      dim(
        `  ${profile.label}: ~${targetPromptTokens} prompt tokens → up to ${profile.maxOutputTokens} output tokens × ${repeats} run(s)`,
      ),
    );
    const result = await benchProfile({
      baseUrl: target.baseUrl,
      model: target.model,
      profile: profileId,
      targetPromptTokens,
      maxOutputTokens: profile.maxOutputTokens,
      repeats,
      timeoutMs: profile.timeoutMs,
      onProgress: progress,
    });
    results.push(result);
    const truncationWarning = promptTruncationWarning(result);
    if (truncationWarning) {
      console.error(yellow(`  warning: ${truncationWarning}`));
    }
    console.error("");
  }

  const failedProfiles = results.filter((result) => !result.runs.some((run) => run.ok));
  if (failedProfiles.length > 0) {
    for (const failedProfile of failedProfiles) {
      const firstError = failedProfile.runs.find((run) => !run.ok)?.error ?? "unknown error";
      console.error(red(`All runs failed for profile "${failedProfile.profile}": ${firstError}`));
    }
    console.error(
      yellow("No report was written. Check the runtime and model, or try fewer profiles or repeats."),
    );
    return 1;
  }

  const runtime: RuntimeInfo = { name: target.name, version: target.version ?? null };
  let report: Report;
  try {
    report = buildReport({ hardware, runtime, model, profiles: results, reporter, notes });
  } catch (error) {
    console.error(red(`Could not build a valid report: ${error instanceof Error ? error.message : String(error)}`));
    return 1;
  }

  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (outFlag === "-") {
    process.stdout.write(serialized);
    return 0;
  }

  let destination: string;
  if (outFlag) {
    const resolved = path.resolve(outFlag);
    const looksLikeDirectory =
      outFlag.endsWith("/") ||
      outFlag.endsWith("\\") ||
      (existsSync(resolved) && statSync(resolved).isDirectory());
    destination = looksLikeDirectory ? path.join(resolved, `${report.id}.json`) : resolved;
  } else {
    destination = path.resolve(process.cwd(), `${report.id}.json`);
  }

  if (existsSync(destination) && !force) {
    console.error(red(`Refusing to overwrite ${destination}. Use --force to overwrite.`));
    return 1;
  }
  mkdirSync(path.dirname(destination), { recursive: true });
  writeFileSync(destination, serialized, "utf8");

  console.log("");
  console.log(bold(`Report ${report.id}`));
  for (const result of results) {
    const verdict = verdictForProfile(result);
    const profile = PROFILES[result.profile];
    const verdictText = verdict ? verdictColor(verdict.level)(verdict.label) : yellow("No verdict");
    const summary = result.summary;
    const okRuns = result.runs.filter((run) => run.ok).length;
    console.log(`  ${profile.label.padEnd(18)} ${verdictText}`);
    console.log(
      dim(
        `    TTFT ${formatMs(summary.ttftMsMedian)} · total ${formatMs(summary.totalMsMedian)} · prefill ${formatTokPerSec(summary.prefillTokPerSecMedian)} · decode ${formatTokPerSec(summary.decodeTokPerSecMedian)}`,
      ),
    );
    console.log(
      dim(
        `    prompt ${formatNumber(summary.promptTokensMedian)} tok · output ${formatNumber(summary.outputTokensMedian)} tok · ${okRuns}/${result.runs.length} runs ok`,
      ),
    );
  }
  console.log("");
  console.log(green(`Wrote ${destination}`));
  const normalizedDestination = destination.split(path.sep).join("/");
  if (normalizedDestination.includes("/data/reports/")) {
    console.log(
      dim(
        "Next: run `fieldllm validate data/reports --field-only` (or `pnpm validate:data`) and open a pull request.",
      ),
    );
  } else {
    console.log(
      dim(
        `Share it: run \`fieldllm submit ${destination}\` to validate the report and open a pull request (requires the GitHub CLI).`,
      ),
    );
  }
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const { positionals, flags } = parseArgv(argv);
  if (flags.help === true) {
    console.log(helpText());
    return 0;
  }
  if (flags.version === true) {
    console.log(readVersion());
    return 0;
  }

  const command = positionals[0] ?? "help";
  const rest = positionals.slice(1);
  switch (command) {
    case "help":
      console.log(helpText());
      return 0;
    case "detect":
      return cmdDetect(flags);
    case "doctor":
      return cmdDoctor(flags);
    case "profiles":
      return cmdProfiles();
    case "bench":
      return cmdBench(flags);
    case "validate":
      return cmdValidate(rest, flags);
    case "compare":
      return cmdCompare(rest, flags);
    case "export":
      return cmdExport(rest, flags);
    case "sweep":
      return cmdSweep(flags);
    case "submit":
      return cmdSubmit(rest, flags);
    case "schema":
      return cmdSchema(flags);
    default:
      console.error(red(`Unknown command "${command}"`));
      console.error("");
      console.error(helpText());
      return 2;
  }
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(red(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  });
