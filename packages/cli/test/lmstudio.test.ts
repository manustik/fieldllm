import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  fetchLmStudioMeta,
  fetchRuntimeModelMeta,
  inferModelMeta,
  mergeModelMeta,
} from "../src/runtimes.js";
import { runSweep } from "../src/sweep.js";

type NativeMode = "native" | "partial" | "unexpected" | "404";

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

const hardware = {
  os: "linux" as const,
  osVersion: "6.0",
  arch: "x64",
  cpu: { model: "Test CPU", logicalCores: 8 },
  ramGb: 16,
  gpus: [{ name: "Test GPU", vramGb: 8, backend: "cuda" as const }],
};

interface MockOptions {
  mode?: NativeMode;
  paths?: string[];
}

async function startMockServer(options: MockOptions = {}): Promise<{
  baseUrl: string;
  origin: string;
}> {
  const mode = options.mode ?? "native";
  const paths = options.paths ?? [];
  const server = createServer((request, response) => {
    if (request.method === "GET") paths.push(request.url ?? "");
    if (request.method === "GET" && request.url === "/api/v0/models") {
      if (mode === "404") {
        response.writeHead(404, { "content-type": "application/json" }).end("{}");
        return;
      }
      if (mode === "unexpected") {
        response
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ data: { id: "not-a-list" } }));
        return;
      }
      const nativeEntry =
        mode === "partial"
          ? {
              id: "smolvlm-500m-instruct",
              object: "model",
              type: "vlm",
              publisher: "mlx-community",
              arch: "idefics3",
              compatibility_type: "mlx",
              state: "not-loaded",
              max_context_length: 8192,
            }
          : {
              id: "meta-llama-3.1-8b-instruct",
              object: "model",
              type: "llm",
              publisher: "lmstudio-community",
              arch: "llama",
              compatibility_type: "gguf",
              quantization: "Q4_K_M",
              state: "loaded",
              max_context_length: 131072,
              loaded_context_length: 4096,
            };
      response.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          object: "list",
          data: [
            nativeEntry,
            {
              id: "text-embedding-nomic-embed-text-v1.5",
              object: "model",
              type: "embeddings",
              publisher: "nomic-ai",
              arch: "nomic-bert",
              compatibility_type: "gguf",
              quantization: "Q4_0",
              state: "not-loaded",
              max_context_length: 2048,
            },
          ],
        }),
      );
      return;
    }
    if (request.method === "GET" && request.url === "/api/tags") {
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ models: [] }));
      return;
    }
    if (request.method === "GET" && request.url === "/v1/models") {
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ data: [{ id: "meta-llama-3.1-8b-instruct" }] }));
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
      const body = JSON.parse(raw) as { max_tokens?: number };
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
  const origin = `http://127.0.0.1:${address.port}`;
  return { baseUrl: `${origin}/v1`, origin };
}

function makeOutDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "fieldllm-lmstudio-"));
  tempDirs.push(dir);
  return dir;
}

describe("LM Studio native model metadata", () => {
  it("maps arch and quantization from /api/v0/models", async () => {
    const { baseUrl } = await startMockServer({ mode: "native" });
    const native = await fetchLmStudioMeta(baseUrl, "meta-llama-3.1-8b-instruct");
    expect(native).toEqual({ family: "llama", quantization: "Q4_K_M" });

    const merged = mergeModelMeta("meta-llama-3.1-8b-instruct", native);
    expect(merged).toEqual({
      family: "llama",
      parametersB: 8,
      quantization: "Q4_K_M",
      sizeGb: null,
    });
  });

  it("tolerates missing optional fields such as quantization", async () => {
    const { baseUrl } = await startMockServer({ mode: "partial" });
    const native = await fetchLmStudioMeta(baseUrl, "smolvlm-500m-instruct");
    expect(native).toEqual({ family: "idefics3" });

    const merged = mergeModelMeta("smolvlm-500m-instruct", native);
    expect(merged.family).toBe("idefics3");
    expect(merged.parametersB).toBeNull();
    expect(merged.quantization).toBeNull();
  });

  it("returns null and falls back to id inference when the native API is missing or malformed", async () => {
    const missing = await startMockServer({ mode: "404" });
    expect(await fetchLmStudioMeta(missing.baseUrl, "qwen2.5-coder:7b-instruct-q4_K_M")).toBeNull();

    const malformed = await startMockServer({ mode: "unexpected" });
    expect(await fetchLmStudioMeta(malformed.baseUrl, "qwen2.5-coder:7b-instruct-q4_K_M")).toBeNull();

    const inferred = inferModelMeta("qwen2.5-coder:7b-instruct-q4_K_M");
    expect(mergeModelMeta("qwen2.5-coder:7b-instruct-q4_K_M", null)).toEqual({
      family: inferred.family,
      parametersB: 7,
      quantization: "Q4_K_M",
      sizeGb: null,
    });
  });

  it("only queries LM Studio for the lm-studio runtime", async () => {
    const paths: string[] = [];
    const { baseUrl } = await startMockServer({ mode: "native", paths });

    expect(await fetchRuntimeModelMeta("openai-compatible", baseUrl, "meta-llama-3.1-8b-instruct")).toBeNull();
    expect(paths).toEqual([]);

    await fetchRuntimeModelMeta("ollama", baseUrl, "meta-llama-3.1-8b-instruct");
    expect(paths).toContain("/api/tags");
    expect(paths).not.toContain("/api/v0/models");

    paths.length = 0;
    const meta = await fetchRuntimeModelMeta("lm-studio", baseUrl, "meta-llama-3.1-8b-instruct");
    expect(meta).toEqual({ family: "llama", quantization: "Q4_K_M" });
    expect(paths).toContain("/api/v0/models");
  });

  it("enriches sweep reports for LM Studio and keeps falling back to id inference", async () => {
    const native = await startMockServer({ mode: "native" });
    const nativeOut = makeOutDir();
    const nativeOutcome = await runSweep({
      baseUrl: native.baseUrl,
      runtime: { name: "lm-studio", version: null },
      hardware,
      models: ["meta-llama-3.1-8b-instruct"],
      profileIds: ["short-chat"],
      outDir: nativeOut,
      repeats: 1,
      skipWarmup: true,
    });
    expect(nativeOutcome.results[0]?.ok).toBe(true);
    expect(nativeOutcome.reports[0]?.model).toEqual({
      id: "meta-llama-3.1-8b-instruct",
      family: "llama",
      parametersB: 8,
      quantization: "Q4_K_M",
      sizeGb: null,
    });

    const missing = await startMockServer({ mode: "404" });
    const fallbackOut = makeOutDir();
    const fallbackOutcome = await runSweep({
      baseUrl: missing.baseUrl,
      runtime: { name: "lm-studio", version: null },
      hardware,
      models: ["qwen2.5-coder:7b-instruct-q4_K_M"],
      profileIds: ["short-chat"],
      outDir: fallbackOut,
      repeats: 1,
      skipWarmup: true,
    });
    expect(fallbackOutcome.results[0]?.ok).toBe(true);
    expect(fallbackOutcome.reports[0]?.model.family).toBe("qwen2.5-coder");
    expect(fallbackOutcome.reports[0]?.model.parametersB).toBe(7);
    expect(fallbackOutcome.reports[0]?.model.quantization).toBe("Q4_K_M");
  });
});
