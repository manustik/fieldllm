import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { reportSchema, type Report } from "fieldllm-core";
import {
  buildPullRequestBody,
  submitReport,
  submitReportFile,
  type GhRunner,
  type GhRunResult,
} from "../src/submit.js";

function makeReport(overrides: Partial<Report> = {}): Report {
  const base = {
    schemaVersion: 1 as const,
    id: "2026-12-17-test-gpu-mock-1b-ollama-abcd",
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
    ],
    notes: "CPU-only run.",
    ...overrides,
  };
  return reportSchema.parse(base);
}

type Handler = (args: string[]) => GhRunResult | undefined;

const joined = (args: string[]): string => args.join(" ");
const ok = (stdout: string | object = ""): GhRunResult => ({
  ok: true,
  stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout),
  stderr: "",
});
const fail = (stderr: string): GhRunResult => ({ ok: false, stdout: "", stderr });

function fakeGh(handlers: Handler[]): { gh: GhRunner; calls: string[][] } {
  const calls: string[][] = [];
  const gh: GhRunner = async (args) => {
    calls.push(args);
    for (const handler of handlers) {
      const result = handler(args);
      if (result) return result;
    }
    return { ok: false, stdout: "", stderr: `unexpected gh call: ${args.join(" ")}` };
  };
  return { gh, calls };
}

describe("buildPullRequestBody", () => {
  it("summarizes the report with verdicts, hardware and reporter", () => {
    const body = buildPullRequestBody(makeReport({ reporter: "manustik", notes: "Ollama CPU-only run." }));
    expect(body).toContain("Submitted with `fieldllm submit`");
    expect(body).toContain("Test GPU (8 GB)");
    expect(body).toContain("`llama3.2:1b`");
    expect(body).toContain("Reporter:** manustik");
    expect(body).toContain("| Short chat | Usable |");
    expect(body).toContain("Ollama CPU-only run.");
  });

  it("marks anonymous reporters and omits empty notes", () => {
    const body = buildPullRequestBody(makeReport({ reporter: null, notes: "   " }));
    expect(body).toContain("Reporter:** anonymous");
    expect(body).not.toContain("### Notes");
  });
});

describe("submitReport", () => {
  it("validates and returns the planned PR without calling gh in dry-run mode", async () => {
    let called = false;
    const gh: GhRunner = async () => {
      called = true;
      return fail("should not be called");
    };
    const report = makeReport();
    const result = await submitReport({ report, dryRun: true, gh });

    expect(called).toBe(false);
    expect(result.dryRun).toBe(true);
    expect(result.prUrl).toBeNull();
    expect(result.repo).toBe("manustik/fieldllm");
    expect(result.branch).toBe(`report/${report.id}`);
    expect(result.filePath).toBe(`data/reports/${report.id}.json`);
    expect(result.prTitle).toContain("llama3.2:1b");
    expect(result.prTitle).toContain("ollama");
  });

  it("opens a same-repository PR when the authenticated user is the maintainer", async () => {
    const report = makeReport();
    const { gh, calls } = fakeGh([
      (args) => (joined(args) === "api user" ? ok({ login: "manustik" }) : undefined),
      (args) =>
        joined(args) === "api repos/manustik/fieldllm/git/ref/heads/main"
          ? ok({ object: { sha: "base123" } })
          : undefined,
      (args) =>
        joined(args).startsWith("api --method POST repos/manustik/fieldllm/git/refs ")
          ? ok({ ref: `refs/heads/report/${report.id}` })
          : undefined,
      (args) =>
        joined(args).startsWith("api --method PUT repos/manustik/fieldllm/contents/")
          ? ok({ content: {} })
          : undefined,
      (args) =>
        joined(args).startsWith("api --method POST repos/manustik/fieldllm/pulls ")
          ? ok({ html_url: "https://github.com/manustik/fieldllm/pull/99" })
          : undefined,
    ]);

    const result = await submitReport({ report, gh });
    expect(result.prUrl).toBe("https://github.com/manustik/fieldllm/pull/99");
    expect(result.fork).toBe("manustik/fieldllm");
    expect(result.branch).toBe(`report/${report.id}`);
    expect(calls.some((args) => joined(args).includes("/forks"))).toBe(false);

    const refCreate = calls.find((args) => joined(args).startsWith("api --method POST repos/manustik/fieldllm/git/refs "));
    expect(joined(refCreate as string[])).toContain(`ref=refs/heads/report/${report.id}`);
    expect(joined(refCreate as string[])).toContain("sha=base123");

    const putCall = calls.find((args) => joined(args).includes("/contents/"));
    const contentArg = (putCall as string[]).find((part) => part.startsWith("content="));
    expect(contentArg).toBeTruthy();
    const decoded = Buffer.from((contentArg as string).slice("content=".length), "base64").toString("utf8");
    expect(JSON.parse(decoded).id).toBe(report.id);

    const prCall = calls.find((args) => joined(args).includes("POST repos/manustik/fieldllm/pulls"));
    expect(prCall).toContain(`head=report/${report.id}`);
    expect(prCall).toContain("base=main");
    expect(prCall).toContain(`title=${result.prTitle}`);
  });

  it("forks and opens a cross-repository PR for contributors", async () => {
    const report = makeReport();
    let forkReady = false;
    const { gh, calls } = fakeGh([
      (args) => (joined(args) === "api user" ? ok({ login: "octocat" }) : undefined),
      (args) =>
        joined(args) === "api repos/octocat/fieldllm"
          ? forkReady
            ? ok({ full_name: "octocat/fieldllm" })
            : fail("Not Found")
          : undefined,
      (args) =>
        joined(args) === "api --method POST repos/manustik/fieldllm/forks"
          ? ((forkReady = true), ok({ full_name: "octocat/fieldllm" }))
          : undefined,
      (args) =>
        joined(args) === "api repos/octocat/fieldllm/git/ref/heads/main"
          ? ok({ object: { sha: "forkbase" } })
          : undefined,
      (args) =>
        joined(args).startsWith("api --method POST repos/octocat/fieldllm/git/refs ")
          ? ok({})
          : undefined,
      (args) =>
        joined(args).startsWith("api --method PUT repos/octocat/fieldllm/contents/")
          ? ok({})
          : undefined,
      (args) =>
        joined(args).startsWith("api --method POST repos/manustik/fieldllm/pulls ")
          ? ok({ html_url: "https://github.com/manustik/fieldllm/pull/100" })
          : undefined,
    ]);

    const result = await submitReport({ report, gh, wait: async () => {} });
    expect(result.fork).toBe("octocat/fieldllm");
    expect(result.prUrl).toBe("https://github.com/manustik/fieldllm/pull/100");

    const prCall = calls.find((args) => joined(args).includes("POST repos/manustik/fieldllm/pulls"));
    expect(prCall).toContain(`head=octocat:report/${report.id}`);
    const putCall = calls.find((args) => joined(args).includes("/contents/"));
    expect(joined(putCall as string[])).toContain("repos/octocat/fieldllm/contents/");
  });

  it("explains how to authenticate when gh is not logged in", async () => {
    const { gh } = fakeGh([
      (args) =>
        joined(args) === "api user"
          ? fail("You are not logged into any GitHub hosts. Run gh auth login to authenticate.")
          : undefined,
    ]);
    await expect(submitReport({ report: makeReport(), gh })).rejects.toThrow(/gh auth login/);
  });

  it("explains how to install gh when the binary is missing", async () => {
    const { gh } = fakeGh([(args) => (joined(args) === "api user" ? fail("spawn gh ENOENT") : undefined)]);
    await expect(submitReport({ report: makeReport(), gh })).rejects.toThrow(/cli\.github\.com/);
  });

  it("reports a clear error when the branch already exists", async () => {
    const { gh } = fakeGh([
      (args) => (joined(args) === "api user" ? ok({ login: "manustik" }) : undefined),
      (args) =>
        joined(args) === "api repos/manustik/fieldllm/git/ref/heads/main"
          ? ok({ object: { sha: "base123" } })
          : undefined,
      (args) =>
        joined(args).startsWith("api --method POST repos/manustik/fieldllm/git/refs ")
          ? fail("Reference already exists")
          : undefined,
    ]);
    await expect(submitReport({ report: makeReport(), gh })).rejects.toThrow(/already exists/);
  });
});

describe("submitReportFile", () => {
  it("rejects example reports", async () => {
    const exampleFile = path.resolve(
      process.cwd(),
      "../../data/examples/example-rtx-4060-llama-3-2-3b-ollama.json",
    );
    await expect(submitReportFile({ filePath: exampleFile, dryRun: true })).rejects.toThrow(
      /source must be "field"/,
    );
  });

  it("accepts a valid field report file and derives the canonical data path", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "fieldllm-submit-"));
    try {
      const report = makeReport();
      const file = path.join(dir, "some-local-name.json");
      writeFileSync(file, JSON.stringify(report), "utf8");
      const result = await submitReportFile({ filePath: file, dryRun: true });
      expect(result.filePath).toBe(`data/reports/${report.id}.json`);
      expect(result.branch).toBe(`report/${report.id}`);
      expect(result.prUrl).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects invalid JSON and missing files", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "fieldllm-submit-"));
    try {
      const badFile = path.join(dir, "bad.json");
      writeFileSync(badFile, "{ not json", "utf8");
      await expect(submitReportFile({ filePath: badFile, dryRun: true })).rejects.toThrow(/Could not read/);
      await expect(
        submitReportFile({ filePath: path.join(dir, "missing.json"), dryRun: true }),
      ).rejects.toThrow(/Could not read/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
