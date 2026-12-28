import { buildExportRecord, toCsv, toJsonl } from "fieldllm-core";
import { loadReportsFromPaths } from "./compare.js";

export type ExportFormat = "csv" | "jsonl";

export const EXPORT_FORMATS: ExportFormat[] = ["csv", "jsonl"];

export function parseExportFormat(raw: string | undefined): ExportFormat {
  const value = (raw ?? "csv").toLowerCase();
  if (value !== "csv" && value !== "jsonl") {
    throw new Error(
      `Unsupported export format "${raw}". Expected one of: ${EXPORT_FORMATS.join(", ")}`,
    );
  }
  return value;
}

export interface ExportOutput {
  count: number;
  format: ExportFormat;
  output: string;
}

/** Loads report files/directories offline and flattens them into CSV or JSONL. */
export function buildExportOutput(targets: string[], format: ExportFormat): ExportOutput {
  const reports = loadReportsFromPaths(targets);
  const records = reports.map(buildExportRecord);
  return {
    count: records.length,
    format,
    output: format === "csv" ? toCsv(records) : toJsonl(records),
  };
}
