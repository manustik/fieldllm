import type { VerdictLevel } from "@fieldllm/core";

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

function paint(code: number, text: string): string {
  return useColor ? `\u001b[${code}m${text}\u001b[0m` : text;
}

export const bold = (text: string): string => paint(1, text);
export const dim = (text: string): string => paint(2, text);
export const red = (text: string): string => paint(31, text);
export const green = (text: string): string => paint(32, text);
export const yellow = (text: string): string => paint(33, text);
export const cyan = (text: string): string => paint(36, text);

export function formatTokPerSec(value: number | null | undefined): string {
  return value == null ? "n/a" : `${value.toFixed(1)} tok/s`;
}

export function formatMs(value: number | null | undefined): string {
  if (value == null) return "n/a";
  if (value >= 60_000) return `${(value / 60_000).toFixed(1)} min`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(2)} s`;
  return `${Math.round(value)} ms`;
}

export function formatNumber(value: number | null | undefined): string {
  if (value == null) return "n/a";
  return Number.isInteger(value)
    ? value.toLocaleString("en-US")
    : value.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

export function verdictColor(level: VerdictLevel): (text: string) => string {
  switch (level) {
    case "smooth":
      return green;
    case "usable":
      return cyan;
    case "sluggish":
      return yellow;
    default:
      return red;
  }
}
