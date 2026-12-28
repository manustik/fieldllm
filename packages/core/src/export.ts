import type { ProfileResult, Report } from "./schema.js";
import { verdictForProfile } from "./verdicts.js";

/** Flat, table-friendly summary of one report, used by site exports and `/reports.json` consumers. */
export interface ExportRecord {
  reportId: string;
  date: string;
  device: string;
  vramGb: number | null;
  ramGb: number;
  cpu: string;
  runtime: string;
  runtimeVersion: string | null;
  modelId: string;
  quantization: string | null;
  parametersB: number | null;
  shortChatVerdict: string | null;
  shortChatDecodeTokPerSec: number | null;
  shortChatTtftMs: number | null;
  longContextVerdict: string | null;
  longContextPrefillTokPerSec: number | null;
  longContextDecodeTokPerSec: number | null;
  longContextTtftMs: number | null;
  reporter: string | null;
}

export interface ExportColumn {
  key: keyof ExportRecord;
  header: string;
}

export const CSV_COLUMNS: ExportColumn[] = [
  { key: "reportId", header: "report_id" },
  { key: "date", header: "date" },
  { key: "device", header: "device" },
  { key: "vramGb", header: "vram_gb" },
  { key: "ramGb", header: "ram_gb" },
  { key: "cpu", header: "cpu" },
  { key: "runtime", header: "runtime" },
  { key: "runtimeVersion", header: "runtime_version" },
  { key: "modelId", header: "model_id" },
  { key: "quantization", header: "quantization" },
  { key: "parametersB", header: "parameters_b" },
  { key: "shortChatVerdict", header: "short_chat_verdict" },
  { key: "shortChatDecodeTokPerSec", header: "short_chat_decode_tok_s" },
  { key: "shortChatTtftMs", header: "short_chat_ttft_ms" },
  { key: "longContextVerdict", header: "long_context_verdict" },
  { key: "longContextPrefillTokPerSec", header: "long_context_prefill_tok_s" },
  { key: "longContextDecodeTokPerSec", header: "long_context_decode_tok_s" },
  { key: "longContextTtftMs", header: "long_context_ttft_ms" },
  { key: "reporter", header: "reporter" },
];

function deviceName(report: Report): string {
  if (report.hardware.gpus.length === 0) return "CPU only";
  return report.hardware.gpus.map((gpu) => gpu.name).join(" + ");
}

function totalVramGb(report: Report): number | null {
  const known = report.hardware.gpus
    .map((gpu) => gpu.vramGb)
    .filter((value): value is number => typeof value === "number" && value > 0);
  if (known.length === 0) return null;
  return Math.round(known.reduce((sum, value) => sum + value, 0) * 10) / 10;
}

function profileVerdict(profile: ProfileResult | undefined): string | null {
  if (!profile) return null;
  return verdictForProfile(profile)?.label ?? null;
}

export function buildExportRecord(report: Report): ExportRecord {
  const shortChat = report.profiles.find((profile) => profile.profile === "short-chat");
  const longContext = report.profiles.find((profile) => profile.profile === "long-context");
  return {
    reportId: report.id,
    date: report.createdAt.slice(0, 10),
    device: deviceName(report),
    vramGb: totalVramGb(report),
    ramGb: report.hardware.ramGb,
    cpu: report.hardware.cpu.model,
    runtime: report.runtime.name,
    runtimeVersion: report.runtime.version ?? null,
    modelId: report.model.id,
    quantization: report.model.quantization ?? null,
    parametersB: report.model.parametersB ?? null,
    shortChatVerdict: profileVerdict(shortChat),
    shortChatDecodeTokPerSec: shortChat?.summary.decodeTokPerSecMedian ?? null,
    shortChatTtftMs: shortChat?.summary.ttftMsMedian ?? null,
    longContextVerdict: profileVerdict(longContext),
    longContextPrefillTokPerSec: longContext?.summary.prefillTokPerSecMedian ?? null,
    longContextDecodeTokPerSec: longContext?.summary.decodeTokPerSecMedian ?? null,
    longContextTtftMs: longContext?.summary.ttftMsMedian ?? null,
    reporter: report.reporter ?? null,
  };
}

/**
 * Formats one CSV cell. Text that starts with a spreadsheet formula trigger is
 * prefixed with an apostrophe (CSV injection protection), and cells containing
 * quotes, commas or newlines are RFC 4180 quoted.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(records: ExportRecord[]): string {
  const lines = [CSV_COLUMNS.map((column) => column.header).join(",")];
  for (const record of records) {
    lines.push(CSV_COLUMNS.map((column) => csvCell(record[column.key])).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

/** Formats flat records as JSON Lines (one compact JSON object per line). */
export function toJsonl(records: ExportRecord[]): string {
  if (records.length === 0) return "";
  return `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
}
