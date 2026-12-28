import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildExportOutput, parseExportFormat } from "../src/export.js";

const examplePath = path.resolve(
  process.cwd(),
  "../../data/examples/example-rtx-4060-llama-3-2-3b-ollama.json",
);
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("export format parsing", () => {
  it("defaults to csv and accepts csv/jsonl case-insensitively", () => {
    expect(parseExportFormat(undefined)).toBe("csv");
    expect(parseExportFormat("csv")).toBe("csv");
    expect(parseExportFormat("JSONL")).toBe("jsonl");
  });

  it("rejects unknown formats", () => {
    expect(() => parseExportFormat("parquet")).toThrow(/Unsupported export format/);
  });
});

describe("buildExportOutput", () => {
  it("exports a report file as CSV", () => {
    const result = buildExportOutput([examplePath], "csv");
    expect(result.format).toBe("csv");
    expect(result.count).toBe(1);
    const lines = result.output.split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(
      "report_id,date,device,vram_gb,ram_gb,cpu,runtime,runtime_version,model_id,quantization,parameters_b,short_chat_verdict,short_chat_decode_tok_s,short_chat_ttft_ms,long_context_verdict,long_context_prefill_tok_s,long_context_decode_tok_s,long_context_ttft_ms,reporter",
    );
    expect(lines[1]).toBe(
      "example-rtx-4060-llama-3-2-3b-ollama,2026-01-15,NVIDIA GeForce RTX 4060,8,32,AMD Ryzen 7 5800X 8-Core Processor,ollama,0.6.0,llama3.2:3b,Q4_K_M,3.2,Smooth,27.5,180.2,Smooth,1994.9,15.4,4120.5,example",
    );
  });

  it("exports reports from a directory as JSONL in deterministic filename order", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "fieldllm-export-"));
    tempDirs.push(dir);
    copyFileSync(examplePath, path.join(dir, "b-report.json"));
    copyFileSync(examplePath, path.join(dir, "a-report.json"));
    writeFileSync(path.join(dir, "notes.txt"), "ignored\n", "utf8");

    const result = buildExportOutput([dir], "jsonl");
    expect(result.format).toBe("jsonl");
    expect(result.count).toBe(2);
    expect(result.output.endsWith("\n")).toBe(true);
    const lines = result.output.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]!) as Record<string, unknown>;
    const second = JSON.parse(lines[1]!) as Record<string, unknown>;
    expect(first.reportId).toBe("example-rtx-4060-llama-3-2-3b-ollama");
    expect(second.reportId).toBe("example-rtx-4060-llama-3-2-3b-ollama");
    expect(first).toHaveProperty("shortChatVerdict", "Smooth");
    expect(first).toHaveProperty("longContextDecodeTokPerSec", 15.4);
  });

  it("rejects missing paths and invalid reports", () => {
    expect(() => buildExportOutput(["does-not-exist"], "csv")).toThrow(/Path not found/);
    const dir = mkdtempSync(path.join(os.tmpdir(), "fieldllm-export-bad-"));
    tempDirs.push(dir);
    writeFileSync(path.join(dir, "bad.json"), "{ not json", "utf8");
    expect(() => buildExportOutput([dir], "csv")).toThrow(/Could not read a JSON report/);
  });
});
