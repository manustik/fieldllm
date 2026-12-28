import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  PROFILE_IDS,
  reportSchema,
  semanticReportProblems,
  verdictForProfile,
  type ProfileId,
  type Report,
  type Verdict,
} from "fieldllm-core";
import { formatMs, formatTokPerSec, verdictColor } from "./output.js";
import { deviceLabel } from "./report.js";
import { csvCell } from "fieldllm-core/export";

export interface ComparisonProfile {
  profile: ProfileId;
  verdict: Verdict | null;
  ttftMs: number;
  totalMs: number;
  prefillTokPerSec: number | null;
  decodeTokPerSec: number | null;
  promptTokens: number;
  outputTokens: number;
}

export interface ComparisonRow {
  reportId: string;
  date: string;
  device: string;
  ramGb: number;
  runtime: string;
  runtimeVersion: string | null;
  modelId: string;
  quantization: string | null;
  parametersB: number | null;
  reporter: string | null;
  profiles: ComparisonProfile[];
}

export function collectReportFiles(targets: string[]): string[] {
  const files: string[] = [];
  for (const target of targets) {
    let stats;
    try {
      stats = statSync(target);
    } catch {
      throw new Error(`Path not found: ${target}`);
    }
    if (stats.isDirectory()) {
      const entries = readdirSync(target)
        .filter((name) => name.endsWith(".json") && !name.startsWith("."))
        .sort();
      for (const entry of entries) files.push(path.join(target, entry));
    } else {
      files.push(target);
    }
  }
  const unique = Array.from(new Set(files));
  if (unique.length === 0) {
    throw new Error(`No report files found in: ${targets.join(", ")}`);
  }
  return unique;
}

export function loadReportsFromPaths(targets: string[]): Report[] {
  return collectReportFiles(targets).map((file) => {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      throw new Error(
        `Could not read a JSON report from ${file}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const parsed = reportSchema.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .slice(0, 6)
        .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
      throw new Error(`Invalid report ${file}:\n  - ${issues.join("\n  - ")}`);
    }
    const problems = semanticReportProblems(parsed.data);
    if (problems.length > 0) {
      throw new Error(`Invalid report ${file}:\n  - ${problems.join("\n  - ")}`);
    }
    return parsed.data;
  });
}

export function buildComparisonRow(report: Report): ComparisonRow {
  const profiles: ComparisonProfile[] = [];
  for (const profileId of PROFILE_IDS) {
    const result = report.profiles.find((candidate) => candidate.profile === profileId);
    if (!result) continue;
    profiles.push({
      profile: profileId,
      verdict: verdictForProfile(result),
      ttftMs: result.summary.ttftMsMedian,
      totalMs: result.summary.totalMsMedian,
      prefillTokPerSec: result.summary.prefillTokPerSecMedian,
      decodeTokPerSec: result.summary.decodeTokPerSecMedian,
      promptTokens: result.summary.promptTokensMedian,
      outputTokens: result.summary.outputTokensMedian,
    });
  }
  return {
    reportId: report.id,
    date: report.createdAt.slice(0, 10),
    device: deviceLabel(report.hardware),
    ramGb: report.hardware.ramGb,
    runtime: report.runtime.name,
    runtimeVersion: report.runtime.version ?? null,
    modelId: report.model.id,
    quantization: report.model.quantization ?? null,
    parametersB: report.model.parametersB ?? null,
    reporter: report.reporter ?? null,
    profiles,
  };
}

function profileFor(row: ComparisonRow, profileId: ProfileId): ComparisonProfile | undefined {
  return row.profiles.find((profile) => profile.profile === profileId);
}

function formatPrefillTokPerSec(value: number | null | undefined): string {
  return value == null ? "n/a" : `${Math.round(value).toLocaleString("en-US")} tok/s`;
}

function visibleLength(text: string): number {
  return text.replace(/\u001b\[[0-9;]*m/g, "").length;
}

function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}…`;
}

function shortChatCell(profile: ComparisonProfile | undefined, colored: boolean): string {
  if (!profile) return "—";
  const verdict = profile.verdict;
  const label = verdict
    ? colored
      ? verdictColor(verdict.level)(verdict.label)
      : verdict.label
    : "No verdict";
  return `${label} · ${formatTokPerSec(profile.decodeTokPerSec)} · TTFT ${formatMs(profile.ttftMs)}`;
}

function longContextCell(profile: ComparisonProfile | undefined, colored: boolean): string {
  if (!profile) return "—";
  const verdict = profile.verdict;
  const label = verdict
    ? colored
      ? verdictColor(verdict.level)(verdict.label)
      : verdict.label
    : "No verdict";
  return `${label} · prefill ${formatPrefillTokPerSec(profile.prefillTokPerSec)} · decode ${formatTokPerSec(profile.decodeTokPerSec)} · TTFT ${formatMs(profile.ttftMs)}`;
}

function markdownCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function markdownProfileCell(profile: ComparisonProfile | undefined, kind: "short" | "long"): string {
  if (!profile) return "—";
  const label = profile.verdict ? `**${profile.verdict.label}**` : "No verdict";
  if (kind === "short") {
    return `${label} · ${formatTokPerSec(profile.decodeTokPerSec)} decode · TTFT ${formatMs(profile.ttftMs)}`;
  }
  return `${label} · ${formatPrefillTokPerSec(profile.prefillTokPerSec)} prefill · ${formatTokPerSec(profile.decodeTokPerSec)} decode · TTFT ${formatMs(profile.ttftMs)}`;
}

/** Human-readable fixed-width table for terminals (verdict labels are colored when stdout is a TTY). */
export function formatComparisonTable(rows: ComparisonRow[]): string {
  const header = ["#", "Device", "Model", "Runtime", "Short chat", "Long context (8k)"];
  const plainBody = rows.map((row, index) => [
    String(index + 1),
    shorten(row.device, 28),
    shorten(`${row.modelId}${row.quantization ? ` (${row.quantization})` : ""}`, 30),
    shorten(`${row.runtime}${row.runtimeVersion ? ` ${row.runtimeVersion}` : ""}`, 22),
    shortChatCell(profileFor(row, "short-chat"), false),
    longContextCell(profileFor(row, "long-context"), false),
  ]);
  const coloredBody = rows.map((row, index) => [
    String(index + 1),
    shorten(row.device, 28),
    shorten(`${row.modelId}${row.quantization ? ` (${row.quantization})` : ""}`, 30),
    shorten(`${row.runtime}${row.runtimeVersion ? ` ${row.runtimeVersion}` : ""}`, 22),
    shortChatCell(profileFor(row, "short-chat"), true),
    longContextCell(profileFor(row, "long-context"), true),
  ]);

  const widths = header.map((title, columnIndex) =>
    Math.max(title.length, ...plainBody.map((cells) => visibleLength(cells[columnIndex] ?? ""))),
  );
  const padLine = (cells: string[]): string =>
    cells.map((cell, columnIndex) => cell + " ".repeat(Math.max(0, widths[columnIndex]! - visibleLength(cell)))).join("  ").trimEnd();

  const lines: string[] = [];
  lines.push(padLine(header));
  lines.push(widths.map((width) => "-".repeat(width)).join("  "));
  for (const cells of coloredBody) lines.push(padLine(cells));
  return lines.join("\n");
}

/** Markdown comparison table for issues, pull requests and discussions. */
export function formatComparisonMarkdown(rows: ComparisonRow[]): string {
  const lines = [
    "| # | Device | Model | Runtime | Short chat | Long context (8k) |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  rows.forEach((row, index) => {
    const model = row.quantization
      ? `\`${markdownCell(row.modelId)}\` (${markdownCell(row.quantization)})`
      : `\`${markdownCell(row.modelId)}\``;
    const runtime = `${row.runtime}${row.runtimeVersion ? ` ${row.runtimeVersion}` : ""}`;
    lines.push(
      `| ${index + 1} | ${markdownCell(row.device)} | ${model} | ${markdownCell(runtime)} | ${markdownProfileCell(profileFor(row, "short-chat"), "short")} | ${markdownProfileCell(profileFor(row, "long-context"), "long")} |`,
    );
  });
  return lines.join("\n");
}

export function formatComparisonJson(rows: ComparisonRow[]): string {
  return JSON.stringify({ schemaVersion: 1, count: rows.length, reports: rows }, null, 2);
}

export const COMPARISON_SORT_KEYS = [
  "date",
  "device",
  "model",
  "runtime",
  "reportId",
  "reporter",
] as const;
export type ComparisonSortKey = (typeof COMPARISON_SORT_KEYS)[number];

export interface ComparisonFilterOptions {
  filter?: string;
  sort?: string;
}

function comparisonSearchText(row: ComparisonRow): string {
  return [
    row.reportId,
    row.date,
    row.device,
    row.ramGb,
    row.runtime,
    row.runtimeVersion ?? "",
    row.modelId,
    row.quantization ?? "",
    row.parametersB ?? "",
    row.reporter ?? "",
    ...row.profiles.flatMap((profile) => [
      profile.profile,
      profile.verdict?.label ?? "",
      profile.verdict?.level ?? "",
    ]),
  ]
    .join(" ")
    .toLowerCase();
}

export function parseComparisonSortKey(raw: string | undefined): ComparisonSortKey | undefined {
  if (raw === undefined) return undefined;
  if (!COMPARISON_SORT_KEYS.includes(raw as ComparisonSortKey)) {
    throw new Error(
      `Invalid --sort "${raw}". Expected one of: ${COMPARISON_SORT_KEYS.join(", ")}`,
    );
  }
  return raw as ComparisonSortKey;
}

function comparisonSortValue(row: ComparisonRow, key: ComparisonSortKey): string {
  switch (key) {
    case "date":
      return row.date;
    case "device":
      return row.device;
    case "model":
      return row.modelId;
    case "runtime":
      return `${row.runtime} ${row.runtimeVersion ?? ""}`;
    case "reportId":
      return row.reportId;
    case "reporter":
      return row.reporter ?? "";
  }
}

export function filterAndSortComparisonRows(
  rows: ComparisonRow[],
  options: ComparisonFilterOptions = {},
): ComparisonRow[] {
  let result = rows;
  const query = options.filter?.trim().toLowerCase() ?? "";
  if (query) {
    result = result.filter((row) => comparisonSearchText(row).includes(query));
  }
  const sortKey = parseComparisonSortKey(options.sort);
  if (sortKey) {
    result = [...result].sort((a, b) =>
      comparisonSortValue(a, sortKey).localeCompare(comparisonSortValue(b, sortKey)),
    );
  }
  return result;
}

const COMPARISON_CSV_COLUMNS = [
  "report_id",
  "date",
  "device",
  "ram_gb",
  "runtime",
  "runtime_version",
  "model_id",
  "quantization",
  "parameters_b",
  "reporter",
  "short_chat_verdict",
  "short_chat_ttft_ms",
  "short_chat_decode_tok_s",
  "long_context_verdict",
  "long_context_ttft_ms",
  "long_context_prefill_tok_s",
  "long_context_decode_tok_s",
] as const;

export function formatComparisonCsv(rows: ComparisonRow[]): string {
  const lines = [COMPARISON_CSV_COLUMNS.join(",")];
  for (const row of rows) {
    const short = profileFor(row, "short-chat");
    const long = profileFor(row, "long-context");
    const cells = [
      row.reportId,
      row.date,
      row.device,
      row.ramGb,
      row.runtime,
      row.runtimeVersion,
      row.modelId,
      row.quantization,
      row.parametersB,
      row.reporter,
      short?.verdict?.label ?? null,
      short?.ttftMs ?? null,
      short?.decodeTokPerSec ?? null,
      long?.verdict?.label ?? null,
      long?.ttftMs ?? null,
      long?.prefillTokPerSec ?? null,
      long?.decodeTokPerSec ?? null,
    ];
    lines.push(cells.map((value) => csvCell(value)).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}
