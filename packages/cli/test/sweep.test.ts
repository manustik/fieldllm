import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveRuntime, resolveTarget } from "../src/runtimes.js";
import { buildSweepSummary, runSweep } from "../src/sweep.js";

interface RecordedRequest {
  model: string;
  maxTokens: number;
  isWarmup: boolean;
}

const servers: Server[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function startMockServer(): Promise<{ baseUrl: string; requests: RecordedRequest[] }> {
  const requests: RecordedRequest[] = [];
  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/v1/models") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: "mock:1b" }, { id: "mock:3b" }] }));
      return;
    }
    if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
      response.writeHead(404, { "content-type": "application/json" }).end("{}");
      return;
    }
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      const body = JSON.parse(raw) as {
        model: string;
        max_tokens: number;
        messages?: Array<{ content?: string }>;
      };
      const prompt = body.messages?.[0]?.content ?? "";
      requests.push({
        model: body.model,
        maxTokens: body.max_tokens,
        isWarmup: prompt.startsWith("Warm-up request"),
      });
      if (body.model === "broken:1b") {
        response
          .writeHead(500, { "content-type": "application/json" })
          .end(JSON.stringify({ error: { message: "model exploded" } }));
        return;
      }

      const outputTokens = Math.min(8, Math.max(1, body.max_tokens ?? 8));
      response.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      const send = (payload: unknown): void => {
        response.write(`data: ${JSON.stringify(payload)}\n\n`);
      };
      send({ choices: [{ delta: { role: "assistant" } }] });
      let sent = 0;
      const next = (): void => {
        if (sent >= outputTokens) {
          send({
            choices: [],
            usage: { prompt_tokens: 12, completion_tokens: outputTokens },
          });
          response.write("data: [DONE]\n\n");
          response.end();
          return;
        }
        sent += 1;
        send({ choices: [{ delta: { content: `${sent}. item\n` } }] });
        setTimeout(next, 1);
      };
      setTimeout(next, 5);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${address.port}/v1`, requests };
}

const hardware = {
  os: "linux" as const,
  osVersion: "6.0",
  arch: "x64",
  cpu: { model: "Test CPU", logicalCores: 8 },
  ramGb: 16,
  gpus: [{ name: "Test GPU", vramGb: 8, backend: "cuda" as const }],
};

function makeOutDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "fieldllm-sweep-"));
  tempDirs.push(dir);
  return dir;
}

describe("runSweep", () => {
  it("warms up each model once, writes one valid report per model and collects results", async () => {
    const { baseUrl, requests } = await startMockServer();
    const outDir = makeOutDir();
    const progress: string[] = [];
    const outcome = await runSweep({
      baseUrl,
      runtime: { name: "openai-compatible", version: "1.2.3" },
      hardware,
      models: ["mock:1b", "mock:3b"],
      profileIds: ["short-chat"],
      outDir,
      repeats: 1,
      onProgress: (message) => progress.push(message),
    });

    expect(outcome.results).toHaveLength(2);
    expect(outcome.results.every((result) => result.ok)).toBe(true);
    expect(outcome.reports.map((report) => report.model.id)).toEqual(["mock:1b", "mock:3b"]);
    expect(outcome.outDir).toBe(outDir);
    expect(progress.some((message) => message.includes("model 1/2: mock:1b"))).toBe(true);
    expect(progress.some((message) => message.includes("wrote "))).toBe(true);

    const files = readdirSync(outDir).filter((file) => file.endsWith(".json"));
    expect(files).toHaveLength(2);
    for (const report of outcome.reports) {
      expect(report.source).toBe("field");
      expect(report.runtime).toEqual({ name: "openai-compatible", version: "1.2.3" });
      expect(report.hardware.cpu.model).toBe("Test CPU");
      expect(report.profiles).toHaveLength(1);
      expect(report.profiles[0]?.profile).toBe("short-chat");
      expect(report.profiles[0]?.runs[0]?.ok).toBe(true);
      expect(report.profiles[0]?.summary.promptTokensMedian).toBe(12);
      const onDisk = JSON.parse(readFileSync(path.join(outDir, `${report.id}.json`), "utf8")) as {
        id: string;
        profiles: unknown[];
      };
      expect(onDisk.id).toBe(report.id);
      expect(onDisk.profiles).toHaveLength(1);
    }
    expect(outcome.reports[0]?.model.family).toBe("mock");
    expect(outcome.reports[0]?.model.parametersB).toBe(1);
    expect(outcome.reports[1]?.model.parametersB).toBe(3);

    expect(requests.filter((request) => request.isWarmup)).toHaveLength(2);
    expect(requests.filter((request) => request.isWarmup).every((request) => request.maxTokens === 4)).toBe(true);
    expect(requests.filter((request) => !request.isWarmup)).toHaveLength(2);
    expect(requests.filter((request) => !request.isWarmup).map((request) => request.model).sort()).toEqual([
      "mock:1b",
      "mock:3b",
    ]);
  });

  it("isolates failures: records the error, keeps going and still writes successful reports", async () => {
    const { baseUrl, requests } = await startMockServer();
    const outDir = makeOutDir();
    const outcome = await runSweep({
      baseUrl,
      runtime: { name: "openai-compatible", version: null },
      hardware,
      models: ["broken:1b", "mock:1b"],
      profileIds: ["short-chat"],
      outDir,
      repeats: 1,
      skipWarmup: true,
    });

    expect(outcome.results[0]?.ok).toBe(false);
    expect(outcome.results[0]?.model).toBe("broken:1b");
    expect(outcome.results[0]?.error).toMatch(/all runs failed for short-chat/);
    expect(outcome.results[0]?.error).toMatch(/HTTP 500/);
    expect(outcome.results[1]?.ok).toBe(true);
    expect(outcome.reports).toHaveLength(1);
    expect(outcome.reports[0]?.model.id).toBe("mock:1b");
    expect(requests.filter((request) => request.isWarmup)).toHaveLength(0);
    expect(requests).toHaveLength(2); // one failed run for broken:1b + one run for mock:1b
    expect(readdirSync(outDir).filter((file) => file.endsWith(".json"))).toHaveLength(1);
  });
  it("skips models with existing reports when skipExisting is enabled", async () => {
    const { baseUrl, requests } = await startMockServer();
    const outDir = makeOutDir();
    const first = await runSweep({
      baseUrl,
      runtime: { name: "openai-compatible", version: "1.2.3" },
      hardware,
      models: ["mock:1b"],
      profileIds: ["short-chat"],
      outDir,
      repeats: 1,
    });
    expect(first.results[0]?.ok).toBe(true);
    const requestsBefore = requests.length;

    const second = await runSweep({
      baseUrl,
      runtime: { name: "openai-compatible", version: "1.2.3" },
      hardware,
      models: ["mock:1b", "mock:3b"],
      profileIds: ["short-chat"],
      outDir,
      repeats: 1,
      skipExisting: true,
    });
    expect(second.results).toHaveLength(2);
    expect(second.results[0]).toMatchObject({
      model: "mock:1b",
      ok: true,
      skipped: true,
    });
    expect(second.results[1]?.ok).toBe(true);
    expect(second.reports.map((report) => report.model.id)).toEqual(["mock:1b", "mock:3b"]);
    expect(requests.slice(requestsBefore).map((request) => request.model)).toEqual(["mock:3b", "mock:3b"]);

    const summary = buildSweepSummary(second);
    expect(summary).toMatchObject({
      schemaVersion: 1,
      outDir,
      written: 1,
      skipped: 1,
      failed: 0,
    });
    expect((summary.results as Array<Record<string, unknown>>)[0]).toMatchObject({
      model: "mock:1b",
      skipped: true,
    });
  });
});

describe("runtime resolution helpers", () => {
  it("resolves a runtime without choosing a model, and still enforces model choice in resolveTarget", async () => {
    const { baseUrl } = await startMockServer();
    const runtime = await resolveRuntime({ baseUrl });
    expect(runtime.name).toBe("openai-compatible");
    expect(runtime.version).toBeNull();
    expect(runtime.models).toEqual(["mock:1b", "mock:3b"]);

    const target = await resolveTarget({ baseUrl, model: "mock:3b" });
    expect(target.model).toBe("mock:3b");
    await expect(resolveTarget({ baseUrl })).rejects.toThrow(/Multiple models are available/);
  });
});
