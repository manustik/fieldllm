import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  PROFILES,
  THRESHOLDS,
  reportJsonSchema,
  reportSchema,
  semanticReportProblems,
  verdictForProfile,
  type ProfileSummary,
  type Report,
} from "../src/index.js";

const examplePath = path.resolve(
  process.cwd(),
  "../../data/examples/example-rtx-4060-llama-3-2-3b-ollama.json",
);

function loadExample(): Report {
  return reportSchema.parse(JSON.parse(readFileSync(examplePath, "utf8")));
}

function summary(overrides: Partial<ProfileSummary> = {}): ProfileSummary {
  return {
    promptTokensMedian: 300,
    outputTokensMedian: 100,
    ttftMsMedian: 100,
    totalMsMedian: 1000,
    prefillTokPerSecMedian: 1000,
    decodeTokPerSecMedian: 20,
    ...overrides,
  };
}

function verdict(profile: "short-chat" | "long-context", overrides: Partial<ProfileSummary>) {
  return verdictForProfile({ profile, summary: summary(overrides) });
}

describe("schema", () => {
  it("parses the bundled example report", () => {
    const report = loadExample();
    expect(report.id).toBe("example-rtx-4060-llama-3-2-3b-ollama");
    expect(report.source).toBe("example");
    expect(report.profiles).toHaveLength(2);
    expect(semanticReportProblems(report)).toEqual([]);
  });

  it("rejects invalid ids and missing fields", () => {
    const report = loadExample();
    expect(reportSchema.safeParse({ ...report, id: "Not A Slug!" }).success).toBe(false);
    const { profiles: _profiles, ...withoutProfiles } = report;
    expect(reportSchema.safeParse(withoutProfiles).success).toBe(false);
  });

  it("detects semantic problems", () => {
    const report = loadExample();
    const broken: Report = {
      ...report,
      profiles: [
        {
          ...report.profiles[0]!,
          settings: { ...report.profiles[0]!.settings, repeats: 2 },
          runs: [{ ok: false, error: "boom", ttftMs: null, totalMs: null, promptTokens: null, outputTokens: null, prefillTokPerSec: null, decodeTokPerSec: null, usageSource: "none" }],
        },
      ],
    };
    const problems = semanticReportProblems(broken);
    expect(problems.some((problem) => problem.includes("at least one successful run"))).toBe(true);
    expect(problems.some((problem) => problem.includes("settings.repeats"))).toBe(true);
  });

  it("generates a JSON Schema object", () => {
    const schema = reportJsonSchema();
    expect(schema.type).toBe("object");
    expect(schema.properties).toBeTruthy();
  });
});

describe("profiles", () => {
  it("defines the two workload profiles", () => {
    expect(PROFILES["short-chat"].targetPromptTokens).toBe(256);
    expect(PROFILES["short-chat"].maxOutputTokens).toBe(128);
    expect(PROFILES["long-context"].targetPromptTokens).toBe(8192);
    expect(PROFILES["long-context"].maxOutputTokens).toBe(64);
  });
});

describe("verdicts", () => {
  it("maps short-chat decode speed to verdicts", () => {
    const decode = THRESHOLDS.shortChat.decode;
    expect(verdict("short-chat", { decodeTokPerSecMedian: decode.smooth })?.level).toBe("smooth");
    expect(verdict("short-chat", { decodeTokPerSecMedian: decode.usable })?.level).toBe("usable");
    expect(verdict("short-chat", { decodeTokPerSecMedian: decode.sluggish })?.level).toBe("sluggish");
    expect(verdict("short-chat", { decodeTokPerSecMedian: 1 })?.level).toBe("not-recommended");
    expect(verdict("short-chat", { decodeTokPerSecMedian: null })).toBeNull();
  });

  it("uses the worst of prefill and decode for long context", () => {
    const { prefill, decode } = THRESHOLDS.longContext;
    expect(
      verdict("long-context", {
        prefillTokPerSecMedian: prefill.smooth,
        decodeTokPerSecMedian: decode.smooth,
      })?.level,
    ).toBe("smooth");
    // Fast prefill cannot rescue a slow decode.
    expect(
      verdict("long-context", {
        prefillTokPerSecMedian: 2000,
        decodeTokPerSecMedian: decode.sluggish,
      })?.level,
    ).toBe("sluggish");
    // Slow prefill drags the verdict down even with good decode.
    expect(
      verdict("long-context", {
        prefillTokPerSecMedian: 50,
        decodeTokPerSecMedian: 30,
      })?.level,
    ).toBe("not-recommended");
    expect(
      verdict("long-context", {
        prefillTokPerSecMedian: prefill.usable,
        decodeTokPerSecMedian: decode.usable,
      })?.level,
    ).toBe("usable");
  });

  it("falls back to the metric that exists and returns null with no data", () => {
    expect(
      verdict("long-context", { prefillTokPerSecMedian: null, decodeTokPerSecMedian: 10 })?.level,
    ).toBe("usable");
    expect(
      verdict("long-context", { prefillTokPerSecMedian: null, decodeTokPerSecMedian: null }),
    ).toBeNull();
  });

  it("includes factual reasons", () => {
    const result = verdict("short-chat", { decodeTokPerSecMedian: 34.24 });
    expect(result?.reasons).toEqual(["Decode 34.2 tok/s"]);
    expect(result?.label).toBe("Smooth");
  });
});
