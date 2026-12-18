import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { reportSchema, type Report } from "fieldllm-core";
import {
  buildComparisonRow,
  collectReportFiles,
  formatComparisonJson,
  formatComparisonMarkdown,
  formatComparisonTable,
  loadReportsFromPaths,
} from "../src/compare.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "fieldllm-compare-"));
  tempDirs.push(dir);
  return dir;
}

function makeReport(overrides: Partial<Report> = {}): Report {
  const base = {
    schemaVersion: 1 as const,
    id: "2026-12-17-test-gpu-llama3-2-1b-ollama-abcd",
    createdAt: "2026-12-17T10:00:00.000Z",
    source: "field" as const,
    reporter: null,
    hardware: {
      os: "linux" as const,
      osVersion: "6.0",
      arch: "x64",
      cpu: { model: "Test CPU", logicalCores: 8 },
      ramGb: 16,
      gpus: [{ name: "Test GPU", vramGb: 8, backend: "cuda" as const }],
    },
    runtime: { name: "ollama" as const, version: "0.40.23" },
    model: {
      id: "llama3.2:1b",
      family: "llama",
      parametersB: 1.2,
      quantization: "Q8_0",
      sizeGb: 1.3,
    },
    profiles: [
      {
        profile: "short-chat" as const,
        settings: {
          targetPromptTokens: 256,
          maxOutputTokens: 128,
          repeats: 1,
          temperature: 0 as const,
        },
        summary: {
          promptTokensMedian: 233,
          outputTokensMedian: 128,
          ttftMsMedian: 1400,
          totalMsMedian: 12000,
          prefillTokPerSecMedian: 166.4,
          decodeTokPerSecMedian: 12,
        },
        runs: [
          {
            ok: true,
            ttftMs: 1400,
            totalMs: 12000,
            promptTokens: 233,
            outputTokens: 128,
            prefillTokPerSec: 166.4,
            decodeTokPerSec: 12,
            usageSource: "api" as const,
          },
        ],
      },
      {
        profile: "long-context" as const,
        settings: {
          targetPromptTokens: 8192,
          maxOutputTokens: 64,
          repeats: 1,
          temperature: 0 as const,
        },
        summary: {
          promptTokensMedian: 6583,
          outputTokensMedian: 64,
          ttftMsMedian: 53100,
          totalMsMedian: 61500,
          prefillTokPerSecMedian: 124,
          decodeTokPerSecMedian: 7.6,
        },
        runs: [
          {
            ok: true,
            ttftMs: 53100,
            totalMs: 61500,
            promptTokens: 6583,
            outputTokens: 64,
            prefillTokPerSec: 124,
            decodeTokPerSec: 7.6,
            usageSource: "api" as const,
          },
        ],
      },
    ],
    notes: null,
    ...overrides,
  };
  return reportSchema.parse(base);
}

function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;]*m/g, "");
}

describe("collectReportFiles / loadReportsFromPaths", () => {
  it("loads JSON files from directories sorted by name and deduplicates repeated paths", () => {
    const dir = makeTempDir();
    const first = makeReport();
    const second = makeReport({
      id: "2026-12-18-second-report-abcd",
      createdAt: "2026-12-18T09:00:00.000Z",
      runtime: { name: "lm-studio", version: null },
    });
    const secondPath = path.join(dir, "b.json");
    const firstPath = path.join(dir, "a.json");
    writeFileSync(firstPath, JSON.stringify(first), "utf8");
    writeFileSync(secondPath, JSON.stringify(second), "utf8");
    writeFileSync(path.join(dir, "notes.txt"), "ignored", "utf8");
    writeFileSync(path.join(dir, ".hidden.json"), "{}", "utf8");

    const loaded = loadReportsFromPaths([dir]);
    expect(loaded.map((report) => report.id)).toEqual([first.id, second.id]);
    expect(collectReportFiles([firstPath, firstPath])).toEqual([firstPath]);
  });

  it("fails clearly for empty directories, missing paths, invalid JSON and invalid reports", () => {
    const dir = makeTempDir();
    expect(() => collectReportFiles([dir])).toThrow(/No report files found/);
    expect(() => loadReportsFromPaths([path.join(dir, "missing.json")])).toThrow(/Path not found/);

    const badJson = path.join(dir, "bad.json");
    writeFileSync(badJson, "{ nope", "utf8");
    expect(() => loadReportsFromPaths([badJson])).toThrow(/Could not read a JSON report/);

    const invalidSchema = path.join(dir, "invalid.json");
    writeFileSync(invalidSchema, JSON.stringify({ id: "Bad ID", schemaVersion: 1 }), "utf8");
    expect(() => loadReportsFromPaths([invalidSchema])).toThrow(/Invalid report/);

    const report = makeReport();
    const semanticFile = path.join(dir, "semantic.json");
    const broken = {
      ...report,
      profiles: [
        {
          ...report.profiles[0],
          settings: { ...report.profiles[0]!.settings, repeats: 5 },
        },
      ],
    };
    writeFileSync(semanticFile, JSON.stringify(broken), "utf8");
    expect(() => loadReportsFromPaths([semanticFile])).toThrow(/settings\.repeats/);
  });
});

describe("buildComparisonRow", () => {
  it("flattens identity, hardware and profile verdicts in canonical profile order", () => {
    const row = buildComparisonRow(makeReport());
    expect(row.reportId).toBe("2026-12-17-test-gpu-llama3-2-1b-ollama-abcd");
    expect(row.date).toBe("2026-12-17");
    expect(row.device).toBe("Test GPU");
    expect(row.ramGb).toBe(16);
    expect(row.runtime).toBe("ollama");
    expect(row.runtimeVersion).toBe("0.40.23");
    expect(row.modelId).toBe("llama3.2:1b");
    expect(row.quantization).toBe("Q8_0");
    expect(row.parametersB).toBe(1.2);
    expect(row.profiles.map((profile) => profile.profile)).toEqual(["short-chat", "long-context"]);
    expect(row.profiles[0]?.verdict?.label).toBe("Usable");
    expect(row.profiles[0]?.verdict?.level).toBe("usable");
    expect(row.profiles[0]?.decodeTokPerSec).toBe(12);
    expect(row.profiles[1]?.verdict?.label).toBe("Sluggish");
    expect(row.profiles[1]?.prefillTokPerSec).toBe(124);
    expect(row.profiles[1]?.ttftMs).toBe(53100);
  });

  it("omits profiles that are not present in the report", () => {
    const report = makeReport();
    const onlyShort = reportSchema.parse({
      ...report,
      profiles: report.profiles.filter((profile) => profile.profile === "short-chat"),
    });
    const row = buildComparisonRow(onlyShort);
    expect(row.profiles).toHaveLength(1);
    expect(row.profiles[0]?.profile).toBe("short-chat");
  });
});

describe("compare output formats", () => {
  const first = makeReport();
  const second = makeReport({
    id: "2026-12-18-second-report-abcd",
    createdAt: "2026-12-18T09:00:00.000Z",
    runtime: { name: "lm-studio", version: null },
    profiles: makeReport().profiles.filter((profile) => profile.profile === "short-chat"),
  });
  const rows = [buildComparisonRow(first), buildComparisonRow(second)];

  it("renders a readable terminal table with a dash for missing profiles", () => {
    const table = stripAnsi(formatComparisonTable(rows));
    const lines = table.split("\n");
    expect(lines[0]).toContain("Device");
    expect(lines[0]).toContain("Short chat");
    expect(lines[0]).toContain("Long context (8k)");
    expect(lines).toHaveLength(4); // header + separator + 2 rows
    expect(table).toContain("Test GPU");
    expect(table).toContain("llama3.2:1b (Q8_0)");
    expect(table).toContain("ollama 0.40.23");
    expect(table).toContain("Usable · 12.0 tok/s · TTFT 1.40 s");
    expect(table).toContain("Sluggish · prefill 124 tok/s · decode 7.6 tok/s · TTFT 53.10 s");
    expect(lines[3]).toContain("—");
    expect(lines[3]).not.toContain("Sluggish");
  });

  it("renders a Markdown table safe for pipes and newlines", () => {
    const weird = makeReport({
      id: "2026-12-19-weird-abcd",
      createdAt: "2026-12-19T09:00:00.000Z",
      hardware: {
        ...makeReport().hardware,
        gpus: [],
        cpu: { model: "Test Xeon | bad\nname", logicalCores: 4 },
      },
    });
    const markdown = formatComparisonMarkdown([...rows, buildComparisonRow(weird)]);
    const lines = markdown.split("\n");
    expect(lines[0]).toBe(
      "| # | Device | Model | Runtime | Short chat | Long context (8k) |",
    );
    expect(lines[1]).toBe("| --- | --- | --- | --- | --- | --- |");
    expect(lines).toHaveLength(5);
    expect(markdown).toContain("`llama3.2:1b` (Q8_0)");
    expect(markdown).toContain("**Usable** · 12.0 tok/s decode · TTFT 1.40 s");
    expect(markdown).toContain(
      "**Sluggish** · 124 tok/s prefill · 7.6 tok/s decode · TTFT 53.10 s",
    );
    expect(markdown).toContain("Test Xeon \\| bad name");
    expect(lines[3]).toContain("| — |");
  });

  it("prints structured JSON with verdict levels", () => {
    const parsed = JSON.parse(formatComparisonJson(rows)) as {
      schemaVersion: number;
      count: number;
      reports: Array<{
        reportId: string;
        profiles: Array<{ profile: string; verdict: { level: string; label: string } | null }>;
      }>;
    };
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.count).toBe(2);
    expect(parsed.reports[0]?.reportId).toBe(first.id);
    expect(parsed.reports[0]?.profiles[0]?.verdict).toEqual({
      level: "usable",
      label: "Usable",
      reasons: ["Decode 12 tok/s"],
    });
    expect(parsed.reports[1]?.profiles.some((profile) => profile.profile === "long-context")).toBe(false);
  });
});
