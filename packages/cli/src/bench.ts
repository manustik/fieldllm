import { randomBytes } from "node:crypto";
import type { ProfileId, ProfileResult, RunResult } from "fieldllm-core";
import { buildPrompt, estimatePromptTokens } from "./prompts.js";

export interface RunOptions {
  baseUrl: string;
  model: string;
  prompt: string;
  maxOutputTokens: number;
  timeoutMs: number;
}

export interface BenchProfileOptions {
  baseUrl: string;
  model: string;
  profile: ProfileId;
  targetPromptTokens: number;
  maxOutputTokens: number;
  repeats: number;
  timeoutMs: number;
  /** Override the random cache-busting nonce (mainly for tests). */
  sessionNonce?: string;
  onProgress?: (message: string) => void;
}

interface StreamEvent {
  error?: string | { message?: string };
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  choices?: Array<{
    delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown };
  }>;
}

interface NonStreamResponse {
  error?: string | { message?: string };
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  choices?: Array<{ message?: { content?: unknown } }>;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

function failed(error: string): RunResult {
  return {
    ok: false,
    error,
    ttftMs: null,
    totalMs: null,
    promptTokens: null,
    outputTokens: null,
    prefillTokPerSec: null,
    decodeTokPerSec: null,
    usageSource: "none",
  };
}

export function describeError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") return "Request timed out";
    const cause = (error as Error & { cause?: { code?: string } }).cause;
    if (cause?.code) return `${error.message} (${cause.code})`;
    return error.message;
  }
  return String(error);
}

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function metricsFromUsage(
  promptText: string,
  promptTokensFromApi: number | null,
  outputTokensFromApi: number | null,
  fallbackOutputTokens: number,
  ttftMs: number,
  totalMs: number,
): Pick<
  RunResult,
  | "promptTokens"
  | "outputTokens"
  | "prefillTokPerSec"
  | "decodeTokPerSec"
  | "usageSource"
> {
  const apiComplete =
    promptTokensFromApi !== null && outputTokensFromApi !== null && outputTokensFromApi > 0;
  const promptTokens = promptTokensFromApi ?? estimatePromptTokens(promptText);
  const outputTokens = apiComplete
    ? (outputTokensFromApi as number)
    : fallbackOutputTokens > 0
      ? fallbackOutputTokens
      : null;

  const prefillTokPerSec = ttftMs > 0 ? round1(promptTokens / (ttftMs / 1000)) : null;
  const decodeTokPerSec =
    outputTokens !== null && outputTokens >= 2 && totalMs > ttftMs
      ? round1((outputTokens - 1) / ((totalMs - ttftMs) / 1000))
      : null;

  return {
    promptTokens,
    outputTokens,
    prefillTokPerSec,
    decodeTokPerSec,
    usageSource: apiComplete ? "api" : "estimated",
  };
}

/**
 * Sends one streaming chat-completion request and measures:
 *  - ttftMs: request start → first non-empty content/reasoning delta
 *  - totalMs: request start → end of stream
 *  - prefillTokPerSec: prompt tokens / TTFT (effective prefill, includes queue/network)
 *  - decodeTokPerSec: (output tokens - 1) / (total - TTFT)
 */
export async function runOnce(options: RunOptions): Promise<RunResult> {
  const url = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const body: Record<string, unknown> = {
    model: options.model,
    messages: [{ role: "user", content: options.prompt }],
    max_tokens: options.maxOutputTokens,
    temperature: 0,
    stream: true,
    stream_options: { include_usage: true },
  };
  const started = performance.now();
  let response: Response;

  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (response.status === 400) {
      // Some OpenAI-compatible servers reject stream_options; retry once without it.
      await response.text().catch(() => "");
      const { stream_options: _streamOptions, ...fallbackBody } = body;
      response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(fallbackBody),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    }
  } catch (error) {
    return failed(describeError(error));
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    return failed(`HTTP ${response.status}: ${text.slice(0, 300)}`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream") || !response.body) {
    // Fallback for servers or proxies that ignore stream: true and return JSON.
    try {
      const json = (await response.json()) as NonStreamResponse;
      const totalMs = round1(performance.now() - started);
      if (json.error) {
        const message =
          typeof json.error === "string" ? json.error : (json.error.message ?? "Server error");
        return failed(message);
      }
      const content = json.choices?.[0]?.message?.content;
      if (!hasText(content)) return failed("No content received from the model");
      const promptTokens =
        typeof json.usage?.prompt_tokens === "number" ? json.usage.prompt_tokens : null;
      const completionTokens =
        typeof json.usage?.completion_tokens === "number" ? json.usage.completion_tokens : null;
      const metrics = metricsFromUsage(
        options.prompt,
        promptTokens,
        completionTokens,
        Math.max(1, Math.ceil(content.length / 4)),
        totalMs,
        totalMs,
      );
      return {
        ok: true,
        ttftMs: totalMs,
        totalMs,
        promptTokens: metrics.promptTokens,
        outputTokens: metrics.outputTokens,
        prefillTokPerSec: metrics.prefillTokPerSec,
        decodeTokPerSec: null, // without streaming there is no honest decode measurement
        usageSource: metrics.usageSource,
      };
    } catch (error) {
      return failed(describeError(error));
    }
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let firstTokenAt: number | null = null;
  let contentChunks = 0;
  let usagePromptTokens: number | null = null;
  let usageCompletionTokens: number | null = null;
  let streamError: string | null = null;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const rawLine = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        newlineIndex = buffer.indexOf("\n");

        const line = rawLine.trim();
        if (!line || !line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;

        let event: StreamEvent;
        try {
          event = JSON.parse(payload) as StreamEvent;
        } catch {
          continue;
        }

        if (event.error) {
          streamError =
            typeof event.error === "string"
              ? event.error
              : (event.error.message ?? "Server error in stream");
          break;
        }
        if (event.usage) {
          if (typeof event.usage.prompt_tokens === "number") {
            usagePromptTokens = event.usage.prompt_tokens;
          }
          if (typeof event.usage.completion_tokens === "number") {
            usageCompletionTokens = event.usage.completion_tokens;
          }
        }
        const delta = event.choices?.[0]?.delta;
        if (
          delta &&
          (hasText(delta.content) || hasText(delta.reasoning_content) || hasText(delta.reasoning))
        ) {
          if (firstTokenAt === null) firstTokenAt = performance.now();
          contentChunks += 1;
        }
      }
      if (streamError) break;
    }
  } catch (error) {
    return failed(describeError(error));
  }

  const totalMs = round1(performance.now() - started);
  if (streamError) return failed(streamError);
  if (firstTokenAt === null || contentChunks === 0) {
    return failed("No content received from the model");
  }

  const ttftMs = round1(firstTokenAt - started);
  const metrics = metricsFromUsage(
    options.prompt,
    usagePromptTokens,
    usageCompletionTokens,
    contentChunks,
    ttftMs,
    totalMs,
  );

  return {
    ok: true,
    ttftMs,
    totalMs,
    promptTokens: metrics.promptTokens,
    outputTokens: metrics.outputTokens,
    prefillTokPerSec: metrics.prefillTokPerSec,
    decodeTokPerSec: metrics.decodeTokPerSec,
    usageSource: metrics.usageSource,
  };
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] as number;
  return ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

function medianNullable(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value != null);
  return present.length === 0 ? null : round1(median(present));
}

export function summarizeRuns(runs: RunResult[]): ProfileResult["summary"] {
  const okRuns = runs.filter((run) => run.ok);
  return {
    promptTokensMedian: round1(median(okRuns.map((run) => run.promptTokens ?? 0))),
    outputTokensMedian: round1(median(okRuns.map((run) => run.outputTokens ?? 0))),
    ttftMsMedian: round1(median(okRuns.map((run) => run.ttftMs ?? 0))),
    totalMsMedian: round1(median(okRuns.map((run) => run.totalMs ?? 0))),
    prefillTokPerSecMedian: medianNullable(okRuns.map((run) => run.prefillTokPerSec)),
    decodeTokPerSecMedian: medianNullable(okRuns.map((run) => run.decodeTokPerSec)),
  };
}

/**
 * If a runtime truncates the prompt to its context window, the API reports far
 * fewer prompt tokens than requested. Modern tokenizers normally produce
 * 75-100% of our 4-chars-per-token target for the filler prose, while a real
 * truncation is typically far below 60% of the target (for example 2,050 vs
 * ~8,192 on an Ollama server with a small default context).
 */
export const PROMPT_TRUNCATION_WARNING_RATIO = 0.6;

export function promptTruncationWarning(
  result: Pick<ProfileResult, "profile" | "settings" | "summary">,
): string | null {
  const target = result.settings.targetPromptTokens;
  const actual = result.summary.promptTokensMedian;
  if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(actual) || actual <= 0) {
    return null;
  }
  if (actual >= target * PROMPT_TRUNCATION_WARNING_RATIO) return null;

  const actualText = Math.round(actual).toLocaleString("en-US");
  const targetText = Math.round(target).toLocaleString("en-US");
  return `the runtime processed only ${actualText} prompt tokens for the ~${targetText} target of "${result.profile}". The server likely truncated the prompt to its context window. Raise the context window (for Ollama: start it with OLLAMA_CONTEXT_LENGTH=8192 or create a model with num_ctx 8192) and re-run, or benchmark a smaller context with --context-tokens.`;
}

export async function benchProfile(options: BenchProfileOptions): Promise<ProfileResult> {
  // Every run gets a unique prompt: same size and shape, but a fresh nonce and
  // variant in the opening tokens so runtime prompt caches cannot be reused.
  const sessionNonce = options.sessionNonce ?? randomBytes(4).toString("hex");
  const runs: RunResult[] = [];

  for (let attempt = 1; attempt <= options.repeats; attempt += 1) {
    const prompt = buildPrompt(options.profile, options.targetPromptTokens, {
      variant: attempt - 1,
      nonce: sessionNonce,
    });
    options.onProgress?.(`${options.profile}: run ${attempt}/${options.repeats}`);
    const run = await runOnce({
      baseUrl: options.baseUrl,
      model: options.model,
      prompt,
      maxOutputTokens: options.maxOutputTokens,
      timeoutMs: options.timeoutMs,
    });
    runs.push(run);
    if (run.ok) {
      options.onProgress?.(
        `  ttft ${Math.round(run.ttftMs ?? 0)} ms · decode ${
          run.decodeTokPerSec == null ? "n/a" : `${run.decodeTokPerSec} tok/s`
        }`,
      );
    } else {
      options.onProgress?.(`  failed: ${run.error ?? "unknown error"}`);
    }
  }

  return {
    profile: options.profile,
    settings: {
      targetPromptTokens: options.targetPromptTokens,
      maxOutputTokens: options.maxOutputTokens,
      repeats: options.repeats,
      temperature: 0,
    },
    summary: summarizeRuns(runs),
    runs,
  };
}

export async function warmupModel(
  baseUrl: string,
  model: string,
  timeoutMs = 300_000,
): Promise<RunResult> {
  return runOnce({
    baseUrl,
    model,
    prompt: "Warm-up request. Reply with the single word: ready.",
    maxOutputTokens: 4,
    timeoutMs,
  });
}
