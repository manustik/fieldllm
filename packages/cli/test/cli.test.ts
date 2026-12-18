import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { ProfileResult } from "fieldllm-core";
import {
  PROMPT_TRUNCATION_WARNING_RATIO,
  benchProfile,
  promptTruncationWarning,
  runOnce,
} from "../src/bench.js";
import { buildPrompt, estimatePromptTokens } from "../src/prompts.js";
import { buildReport, makeReportId } from "../src/report.js";
import { guessRuntimeName, inferModelMeta, normalizeBaseUrl } from "../src/runtimes.js";

interface MockOptions {
  delayFirstChunkMs?: number;
  chunkDelayMs?: number;
  outputTokens?: number;
  promptTokens?: number;
  rejectStreamOptions?: boolean;
  omitUsage?: boolean;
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

async function startMockServer(options: MockOptions = {}): Promise<{ baseUrl: string }> {
  const outputTokens = options.outputTokens ?? 8;
  const promptTokens = options.promptTokens ?? 12;
  const delayFirstChunkMs = options.delayFirstChunkMs ?? 15;
  const chunkDelayMs = options.chunkDelayMs ?? 3;

  const server = createServer((request, response) => {
    if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
      response.writeHead(404, { "content-type": "application/json" }).end("{}");
      return;
    }

    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      const body = JSON.parse(raw) as { stream_options?: unknown };
      if (options.rejectStreamOptions && body.stream_options) {
        response
          .writeHead(400, { "content-type": "application/json" })
          .end(JSON.stringify({ error: { message: "stream_options is not supported" } }));
        return;
      }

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
      const sendContent = (): void => {
        if (sent >= outputTokens) {
          if (!options.omitUsage) {
            send({
              choices: [],
              usage: { prompt_tokens: promptTokens, completion_tokens: outputTokens },
            });
          }
          response.write("data: [DONE]\n\n");
          response.end();
          return;
        }
        sent += 1;
        send({ choices: [{ delta: { content: `${sent}. item\n` } }] });
        setTimeout(sendContent, chunkDelayMs);
      };
      setTimeout(sendContent, delayFirstChunkMs);
    });
  });

  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${address.port}/v1` };
}

describe("prompts", () => {
  it("builds deterministic prompts near the target size", () => {
    const prompt = buildPrompt("short-chat", 256);
    expect(prompt).toBe(buildPrompt("short-chat", 256));
    expect(prompt).toContain("counting from 1 to 200");
    const estimated = estimatePromptTokens(prompt);
    expect(estimated).toBeGreaterThan(180);
    expect(estimated).toBeLessThan(340);

    const longPrompt = buildPrompt("long-context", 8192);
    expect(estimatePromptTokens(longPrompt)).toBeGreaterThan(7500);
    expect(longPrompt.length).toBeGreaterThan(prompt.length * 10);
  });

  it("cache-busts prompts by nonce and variant", () => {
    const base = buildPrompt("long-context", 8192, { variant: 0, nonce: "aaaa" });
    const otherNonce = buildPrompt("long-context", 8192, { variant: 0, nonce: "bbbb" });
    const otherVariant = buildPrompt("long-context", 8192, { variant: 1, nonce: "aaaa" });
    expect(base).not.toBe(otherNonce);
    expect(base).not.toBe(otherVariant);
    // The difference must appear in the opening tokens, not only at the end,
    // so prefix caches cannot be reused.
    expect(base.split("\n")[0]).not.toBe(otherNonce.split("\n")[0]);
    expect(base.split("\n")[0]).not.toBe(otherVariant.split("\n")[0]);
  });
});

describe("runOnce", () => {
  it("measures TTFT, prefill, decode and uses API usage", async () => {
    const { baseUrl } = await startMockServer({
      delayFirstChunkMs: 40,
      chunkDelayMs: 4,
      outputTokens: 10,
      promptTokens: 12,
    });
    const result = await runOnce({
      baseUrl,
      model: "mock-model",
      prompt: "hello",
      maxOutputTokens: 10,
      timeoutMs: 5000,
    });

    expect(result.ok).toBe(true);
    expect(result.usageSource).toBe("api");
    expect(result.promptTokens).toBe(12);
    expect(result.outputTokens).toBe(10);
    expect(result.ttftMs).not.toBeNull();
    expect(result.totalMs).not.toBeNull();
    expect(result.ttftMs as number).toBeGreaterThanOrEqual(25);
    expect(result.totalMs as number).toBeGreaterThan(result.ttftMs as number);
    expect(result.prefillTokPerSec as number).toBeGreaterThan(0);
    expect(result.decodeTokPerSec as number).toBeGreaterThan(0);
  });

  it("retries without stream_options and estimates usage when the server omits it", async () => {
    const { baseUrl } = await startMockServer({
      rejectStreamOptions: true,
      omitUsage: true,
      delayFirstChunkMs: 5,
      chunkDelayMs: 1,
      outputTokens: 6,
    });
    const result = await runOnce({
      baseUrl,
      model: "mock-model",
      prompt: "hello world",
      maxOutputTokens: 6,
      timeoutMs: 5000,
    });

    expect(result.ok).toBe(true);
    expect(result.usageSource).toBe("estimated");
    expect(result.outputTokens).toBe(6);
    expect(result.promptTokens).toBe(estimatePromptTokens("hello world"));
  });

  it("returns a readable error when the endpoint is missing", async () => {
    const { baseUrl } = await startMockServer();
    const result = await runOnce({
      baseUrl: `${baseUrl}/wrong`,
      model: "mock-model",
      prompt: "hello",
      maxOutputTokens: 4,
      timeoutMs: 2000,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(result.usageSource).toBe("none");
  });
});

describe("benchProfile + report", () => {
  it("produces a valid report from measured runs", async () => {
    const { baseUrl } = await startMockServer({
      delayFirstChunkMs: 8,
      chunkDelayMs: 1,
      outputTokens: 4,
      promptTokens: 9,
    });
    const profileResult = await benchProfile({
      baseUrl,
      model: "mock:1b",
      profile: "short-chat",
      targetPromptTokens: 64,
      maxOutputTokens: 4,
      repeats: 2,
      timeoutMs: 5000,
    });

    expect(profileResult.runs).toHaveLength(2);
    expect(profileResult.runs.every((run) => run.ok)).toBe(true);
    expect(profileResult.settings.repeats).toBe(2);
    expect(profileResult.summary.promptTokensMedian).toBe(9);
    expect(profileResult.summary.outputTokensMedian).toBe(4);
    expect(profileResult.summary.decodeTokPerSecMedian).toBeGreaterThan(0);
    // The mock reports 9 prompt tokens for a 64-token target, so the truncation guard triggers.
    expect(promptTruncationWarning(profileResult)).toContain("only 9 prompt tokens");

    const report = buildReport({
      createdAt: "2026-12-17T10:00:00.000Z",
      hardware: {
        os: "linux",
        arch: "x64",
        cpu: { model: "Test CPU", logicalCores: 8 },
        ramGb: 16,
        gpus: [],
      },
      runtime: { name: "ollama", version: "0.6.0" },
      model: { id: "mock:1b", family: "mock", parametersB: 1 },
      profiles: [profileResult],
      reporter: "tester",
    });

    expect(report.id).toMatch(/^[a-z0-9][a-z0-9-]{2,119}$/);
    expect(report.id).toContain("2026-12-17");
    expect(report.id).toContain("mock-1b");
    expect(report.profiles).toHaveLength(1);
  });
});

describe("promptTruncationWarning", () => {
  function resultWithPromptTokens(
    actual: number,
    target: number,
  ): Pick<ProfileResult, "profile" | "settings" | "summary"> {
    return {
      profile: "long-context",
      settings: {
        targetPromptTokens: target,
        maxOutputTokens: 64,
        repeats: 1,
        temperature: 0,
      },
      summary: {
        promptTokensMedian: actual,
        outputTokensMedian: 64,
        ttftMsMedian: 1000,
        totalMsMedian: 2000,
        prefillTokPerSecMedian: 100,
        decodeTokPerSecMedian: 10,
      },
    };
  }

  it("does not warn when reported prompt tokens are close to the target", () => {
    expect(promptTruncationWarning(resultWithPromptTokens(6583, 8192))).toBeNull();
    expect(promptTruncationWarning(resultWithPromptTokens(233, 256))).toBeNull();
    // Exactly at the threshold is still accepted.
    expect(promptTruncationWarning(resultWithPromptTokens(8192 * PROMPT_TRUNCATION_WARNING_RATIO, 8192))).toBeNull();
  });

  it("warns clearly when the runtime clearly truncated the prompt", () => {
    const warning = promptTruncationWarning(resultWithPromptTokens(2050, 8192));
    expect(warning).not.toBeNull();
    expect(warning).toContain("only 2,050 prompt tokens");
    expect(warning).toContain("~8,192 target");
    expect(warning).toContain('"long-context"');
    expect(warning).toContain("OLLAMA_CONTEXT_LENGTH=8192");
    expect(warning).toContain("num_ctx 8192");
    expect(warning).toContain("--context-tokens");
  });

  it("respects a custom --context-tokens target and ignores invalid numbers", () => {
    expect(promptTruncationWarning(resultWithPromptTokens(1500, 2048))).toBeNull();
    expect(promptTruncationWarning(resultWithPromptTokens(1200, 2048))).not.toBeNull();
    expect(promptTruncationWarning(resultWithPromptTokens(4096, 8192))).not.toBeNull();
    expect(promptTruncationWarning(resultWithPromptTokens(0, 8192))).toBeNull();
    expect(promptTruncationWarning(resultWithPromptTokens(Number.NaN, 8192))).toBeNull();
  });
});

describe("helpers", () => {
  it("infers model metadata from common identifiers", () => {
    expect(inferModelMeta("llama3.2:3b").parametersB).toBe(3);
    expect(inferModelMeta("llama3.2:3b").family).toBe("llama3.2");
    const coder = inferModelMeta("qwen2.5-coder:7b-instruct-q4_K_M");
    expect(coder.parametersB).toBe(7);
    expect(coder.quantization).toBe("Q4_K_M");
    expect(inferModelMeta("Qwen3.6-35B-A3B").parametersB).toBe(35);
  });

  it("normalizes base URLs and guesses runtimes by port", () => {
    expect(normalizeBaseUrl("http://127.0.0.1:11434/v1///")).toBe("http://127.0.0.1:11434/v1");
    expect(guessRuntimeName("http://127.0.0.1:11434/v1")).toBe("ollama");
    expect(guessRuntimeName("http://127.0.0.1:1234/v1")).toBe("lm-studio");
    expect(guessRuntimeName("http://example.test:9999/v1")).toBe("openai-compatible");
  });

  it("generates ids that respect the schema regex", () => {
    const id = makeReportId({
      createdAt: "2026-12-17T10:00:00.000Z",
      hardware: {
        os: "windows",
        arch: "x64",
        cpu: { model: "AMD Ryzen 7 5800X 8-Core Processor", logicalCores: 16 },
        ramGb: 32,
        gpus: [{ name: "NVIDIA GeForce RTX 4060", vramGb: 8, backend: "cuda" }],
      },
      model: { id: "llama3.2:3b" },
      runtime: { name: "ollama", version: null },
    });
    expect(id).toMatch(/^[a-z0-9][a-z0-9-]{2,119}$/);
    expect(id).toMatch(/^2026-12-17-nvidia-geforce-rtx-4060-llama3-2-3b-ollama-[0-9a-f]{4}$/);
  });
});
