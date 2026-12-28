import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CSV_COLUMNS, buildExportRecord, csvCell, toCsv, toJsonl } from "../src/export.js";
import { reportSchema } from "../src/index.js";

const examplePath = path.resolve(
  process.cwd(),
  "../../data/examples/example-rtx-4060-llama-3-2-3b-ollama.json",
);

function loadExample() {
  return reportSchema.parse(JSON.parse(readFileSync(examplePath, "utf8")));
}

describe("buildExportRecord", () => {
  it("flattens hardware, model, verdicts and metrics for a report", () => {
    const record = buildExportRecord(loadExample());
    expect(record).toEqual({
      reportId: "example-rtx-4060-llama-3-2-3b-ollama",
      date: "2026-01-15",
      device: "NVIDIA GeForce RTX 4060",
      vramGb: 8,
      ramGb: 32,
      cpu: "AMD Ryzen 7 5800X 8-Core Processor",
      runtime: "ollama",
      runtimeVersion: "0.6.0",
      modelId: "llama3.2:3b",
      quantization: "Q4_K_M",
      parametersB: 3.2,
      shortChatVerdict: "Smooth",
      shortChatDecodeTokPerSec: 27.5,
      shortChatTtftMs: 180.2,
      longContextVerdict: "Smooth",
      longContextPrefillTokPerSec: 1994.9,
      longContextDecodeTokPerSec: 15.4,
      longContextTtftMs: 4120.5,
      reporter: "example",
    });
  });

  it("sums known VRAM across GPUs and reports CPU-only machines", () => {
    const example = loadExample();
    const multiGpu = reportSchema.parse({
      ...example,
      hardware: {
        ...example.hardware,
        gpus: [
          { name: "GPU A", vramGb: 8 },
          { name: "GPU B", vramGb: 12.5 },
          { name: "GPU C", vramGb: null },
        ],
      },
    });
    const multiRecord = buildExportRecord(multiGpu);
    expect(multiRecord.device).toBe("GPU A + GPU B + GPU C");
    expect(multiRecord.vramGb).toBe(20.5);

    const cpuOnly = reportSchema.parse({
      ...example,
      hardware: { ...example.hardware, gpus: [] },
    });
    const cpuRecord = buildExportRecord(cpuOnly);
    expect(cpuRecord.device).toBe("CPU only");
    expect(cpuRecord.vramGb).toBeNull();
  });

  it("leaves profile columns empty/null when a profile is missing", () => {
    const example = loadExample();
    const withoutLong = reportSchema.parse({
      ...example,
      profiles: example.profiles.filter((profile) => profile.profile !== "long-context"),
    });
    const record = buildExportRecord(withoutLong);
    expect(record.shortChatVerdict).toBe("Smooth");
    expect(record.longContextVerdict).toBeNull();
    expect(record.longContextPrefillTokPerSec).toBeNull();
    expect(record.longContextDecodeTokPerSec).toBeNull();
    expect(record.longContextTtftMs).toBeNull();

    const cells = toCsv([record]).split("\r\n")[1].split(",");
    expect(cells).toHaveLength(CSV_COLUMNS.length);
    expect(cells.slice(14, 18)).toEqual(["", "", "", ""]);
    expect(cells[18]).toBe("example");
  });
});

describe("csvCell", () => {
  it("handles empty values and plain numbers", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(34.2)).toBe("34.2");
    expect(csvCell("plain text")).toBe("plain text");
  });

  it("quotes commas, quotes and newlines according to RFC 4180", () => {
    expect(csvCell("hello, world")).toBe('"hello, world"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(csvCell("cr\rhere")).toBe('"cr\rhere"');
  });

  it("neutralizes spreadsheet formula injection", () => {
    expect(csvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(csvCell("+1+1")).toBe("'+1+1");
    expect(csvCell("-2+3")).toBe("'-2+3");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("\tcmd")).toBe("'\tcmd");
    // Formula trigger plus quoting characters gets both protections.
    expect(csvCell("=CMD(A1,B1)")).toBe("\"'=CMD(A1,B1)\"");
  });
});

describe("toCsv", () => {
  it("writes the documented header, a CRLF row per record and a trailing CRLF", () => {
    const csv = toCsv([buildExportRecord(loadExample())]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(
      "report_id,date,device,vram_gb,ram_gb,cpu,runtime,runtime_version,model_id,quantization,parameters_b,short_chat_verdict,short_chat_decode_tok_s,short_chat_ttft_ms,long_context_verdict,long_context_prefill_tok_s,long_context_decode_tok_s,long_context_ttft_ms,reporter",
    );
    expect(lines[1]).toBe(
      "example-rtx-4060-llama-3-2-3b-ollama,2026-01-15,NVIDIA GeForce RTX 4060,8,32,AMD Ryzen 7 5800X 8-Core Processor,ollama,0.6.0,llama3.2:3b,Q4_K_M,3.2,Smooth,27.5,180.2,Smooth,1994.9,15.4,4120.5,example",
    );
    expect(lines[2]).toBe("");
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("returns only the header row for an empty selection", () => {
    const csv = toCsv([]);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv.split("\r\n")).toHaveLength(2);
    expect(csv.split("\r\n")[0]).toContain("report_id,date,device");
  });
});

describe("toJsonl", () => {
  it("writes one compact JSON object per record with a trailing newline", () => {
    const record = buildExportRecord(loadExample());
    const jsonl = toJsonl([record, record]);
    expect(jsonl.endsWith("\n")).toBe(true);
    const lines = jsonl.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]!)).toEqual(record);
    expect(JSON.parse(lines[1]!)).toEqual(record);
  });

  it("returns an empty string for an empty selection", () => {
    expect(toJsonl([])).toBe("");
  });
});
