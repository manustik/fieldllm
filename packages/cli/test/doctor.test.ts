import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { runDoctor } from "../src/doctor.js";

interface MockOptions {
  models?: string[];
  nCtx?: number;
  buildInfo?: string;
}

const servers: Server[] = [];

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
});

async function startMockServer(options: MockOptions = {}): Promise<string> {
  const models = options.models ?? ["mock:1b", "mock:3b"];
  const server = createServer((request, response) => {
    if (request.url === "/v1/models") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: models.map((id) => ({ id })) }));
      return;
    }
    if (request.url === "/props") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          build_info: options.buildInfo ?? "b4321",
          default_generation_settings: { n_ctx: options.nCtx ?? 16384 },
        }),
      );
      return;
    }
    response.writeHead(404, { "content-type": "application/json" }).end("{}");
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}/v1`;
}

describe("doctor diagnostics", () => {
  it("reports ready when runtime, model and context window are healthy", async () => {
    const baseUrl = await startMockServer({ nCtx: 16384, buildInfo: "b4321" });
    const report = await runDoctor({
      runtime: "llama-cpp",
      baseUrl,
      model: "mock:1b",
      timeoutMs: 1000,
    });
    expect(report.schemaVersion).toBe("1");
    expect(report.ready).toBe(true);
    expect(report.runtimes).toHaveLength(1);
    expect(report.runtimes[0]).toMatchObject({
      name: "llama-cpp",
      version: "b4321",
      selectedModel: "mock:1b",
      contextWindow: 16384,
      contextSource: "/props",
    });
    expect(report.checks.every((check) => check.status !== "error")).toBe(true);
    expect(report.checks.some((check) => check.id === "context:llama-cpp" && check.status === "ok")).toBe(true);
    expect(report.recommendations).toContain(
      "Ready to benchmark: `fieldllm bench --runtime llama-cpp --model mock:1b`.",
    );
  });

  it("warns and is not ready when the context window is too small or missing", async () => {
    const smallContext = await runDoctor({
      runtime: "llama-cpp",
      baseUrl: await startMockServer({ nCtx: 4096 }),
      model: "mock:1b",
      timeoutMs: 1000,
    });
    expect(smallContext.ready).toBe(false);
    const contextCheck = smallContext.checks.find((check) => check.id === "context:llama-cpp");
    expect(contextCheck?.status).toBe("warn");
    expect(contextCheck?.message).toContain("4096");

    const multipleModels = await runDoctor({
      runtime: "llama-cpp",
      baseUrl: await startMockServer({ nCtx: 16384 }),
      timeoutMs: 1000,
    });
    expect(multipleModels.ready).toBe(false);
    expect(multipleModels.selectedModel).toBeNull();
    expect(
      multipleModels.checks.find((check) => check.id === "models:llama-cpp")?.message,
    ).toContain("Multiple models");
    expect(multipleModels.recommendations.some((line) => line.includes("--model"))).toBe(true);
  });

  it("reports no runtime when the endpoint is unreachable", async () => {
    const report = await runDoctor({
      runtime: "openai-compatible",
      baseUrl: "http://127.0.0.1:1/v1",
      timeoutMs: 250,
    });
    expect(report.ready).toBe(false);
    expect(report.runtimes).toEqual([]);
    expect(report.checks.find((check) => check.id === "runtime")?.status).toBe("error");
    expect(report.recommendations.length).toBeGreaterThan(0);
  });
});
