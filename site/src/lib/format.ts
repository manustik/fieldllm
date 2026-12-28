import type { Report } from "fieldllm-core";

export function formatTokPerSec(value: number | null | undefined, digits = 1): string {
  return value == null ? "—" : `${value.toFixed(digits)} tok/s`;
}

export function formatPrefill(value: number | null | undefined): string {
  return value == null ? "—" : `${Math.round(value).toLocaleString("en-US")} tok/s`;
}

export function formatMs(value: number | null | undefined): string {
  if (value == null) return "—";
  if (value >= 60_000) return `${(value / 60_000).toFixed(1)} min`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(2)} s`;
  return `${Math.round(value)} ms`;
}

export function formatNumber(value: number | null | undefined): string {
  if (value == null) return "—";
  return Math.round(value).toLocaleString("en-US");
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function gpuLabel(report: Report): string {
  if (report.hardware.gpus.length === 0) return "CPU only";
  return report.hardware.gpus.map((gpu) => gpu.name).join(" + ");
}

export function gpuLabelEs(report: Report): string {
  if (report.hardware.gpus.length === 0) return "Solo CPU";
  return report.hardware.gpus.map((gpu) => gpu.name).join(" + ");
}

export function formatDateEs(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("es-ES", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

const VERDICT_LABELS_ES: Record<string, string> = {
  Smooth: "Fluido",
  Usable: "Usable",
  Sluggish: "Lento",
  "Not recommended": "No recomendado",
};

export function verdictLabelEs(label: string): string {
  return VERDICT_LABELS_ES[label] ?? label;
}
