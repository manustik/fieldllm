import { PROFILES, type Hardware } from "fieldllm-core";
import { detectHardware } from "./hardware.js";
import {
  RUNTIME_CANDIDATES,
  detectRuntimes,
  fetchRuntimeModelMeta,
  guessRuntimeName,
  normalizeBaseUrl,
  parseRuntimeName,
  probeRuntime,
  type DetectedRuntime,
  type ModelMeta,
} from "./runtimes.js";

export interface DoctorOptions {
  runtime?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
}

export interface DoctorCheck {
  id: string;
  status: "ok" | "warn" | "error";
  message: string;
}

export interface DoctorRuntime extends DetectedRuntime {
  selectedModel: string | null;
  modelMeta: ModelMeta | null;
  contextWindow: number | null;
  contextSource: string | null;
}

export interface DoctorReport {
  schemaVersion: "1";
  hardware: Hardware;
  runtimes: DoctorRuntime[];
  selectedRuntime: string | null;
  selectedModel: string | null;
  contextWindow: number | null;
  ready: boolean;
  checks: DoctorCheck[];
  recommendations: string[];
}

async function fetchJsonBestEffort(url: string, timeoutMs = 1500): Promise<unknown | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

function positiveNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

async function fetchContextWindow(
  runtime: DetectedRuntime,
  modelId: string | null,
): Promise<{ contextWindow: number | null; source: string | null }> {
  let origin: string;
  try {
    origin = new URL(runtime.baseUrl).origin;
  } catch {
    return { contextWindow: null, source: null };
  }

  if (runtime.name === "llama-cpp") {
    const props = await fetchJsonBestEffort(`${origin}/props`);
    if (props && typeof props === "object") {
      const record = props as Record<string, unknown>;
      const generation = record.default_generation_settings;
      const generationContext =
        generation && typeof generation === "object"
          ? positiveNumber((generation as Record<string, unknown>).n_ctx)
          : null;
      const context =
        generationContext ??
        positiveNumber(record.n_ctx) ??
        positiveNumber(record.context_length) ??
        positiveNumber(record.n_ctx_train);
      if (context !== null) return { contextWindow: context, source: "/props" };
    }
  }

  if (runtime.name === "lm-studio") {
    const payload = await fetchJsonBestEffort(`${origin}/api/v0/models`);
    const data = payload && typeof payload === "object" ? (payload as { data?: unknown }).data : null;
    if (Array.isArray(data)) {
      const entries = data.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object");
      const entry =
        entries.find((item) => item.id === modelId) ??
        entries.find((item) => typeof item.id === "string" && modelId !== null && item.id.toLowerCase() === modelId.toLowerCase()) ??
        entries[0];
      const context = entry
        ? positiveNumber(entry.max_context_length) ??
          positiveNumber(entry.context_length) ??
          positiveNumber(entry.loaded_context_length)
        : null;
      if (context !== null) return { contextWindow: context, source: "/api/v0/models" };
    }
  }

  if (runtime.name === "ollama") {
    const ps = await fetchJsonBestEffort(`${origin}/api/ps`);
    const models = ps && typeof ps === "object" ? (ps as { models?: unknown }).models : null;
    if (Array.isArray(models)) {
      const entries = models.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object");
      const entry =
        entries.find((item) => item.name === modelId || item.model === modelId) ?? entries[0];
      const context = entry ? positiveNumber(entry.context_length) : null;
      if (context !== null) return { contextWindow: context, source: "/api/ps" };
    }
    const envValue = Number(process.env.OLLAMA_CONTEXT_LENGTH);
    if (Number.isInteger(envValue) && envValue > 0) {
      return { contextWindow: envValue, source: "OLLAMA_CONTEXT_LENGTH" };
    }
  }

  const modelsPayload = await fetchJsonBestEffort(`${runtime.baseUrl}/models`);
  const rows =
    modelsPayload && typeof modelsPayload === "object"
      ? (modelsPayload as { data?: unknown }).data
      : null;
  if (Array.isArray(rows)) {
    const entries = rows.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object");
    const entry =
      entries.find((item) => item.id === modelId) ??
      entries.find((item) => typeof item.id === "string" && modelId !== null && item.id.toLowerCase() === modelId.toLowerCase()) ??
      entries[0];
    const context = entry
      ? positiveNumber(entry.context_length) ?? positiveNumber(entry.max_model_len)
      : null;
    if (context !== null) return { contextWindow: context, source: "/v1/models" };
  }
  return { contextWindow: null, source: null };
}

async function selectRuntimes(options: DoctorOptions): Promise<{
  runtimes: DetectedRuntime[];
  requestedLabel: string | null;
}> {
  const timeoutMs = options.timeoutMs ?? 1500;
  const baseUrl = options.baseUrl ? normalizeBaseUrl(options.baseUrl) : undefined;
  if (baseUrl) {
    const name = options.runtime ? parseRuntimeName(options.runtime) : guessRuntimeName(baseUrl);
    const probed = await probeRuntime(name, baseUrl, timeoutMs);
    return { runtimes: probed ? [probed] : [], requestedLabel: `${name} at ${baseUrl}` };
  }
  if (options.runtime) {
    const name = parseRuntimeName(options.runtime);
    const candidate = RUNTIME_CANDIDATES.find((entry) => entry.name === name);
    if (!candidate) {
      return {
        runtimes: [],
        requestedLabel: `${name} (needs --base-url <url>)`,
      };
    }
    const probed = await probeRuntime(name, candidate.baseUrl, timeoutMs);
    return {
      runtimes: probed ? [probed] : [],
      requestedLabel: `${name} at ${candidate.baseUrl}`,
    };
  }
  const detected = await detectRuntimes(timeoutMs);
  return { runtimes: detected, requestedLabel: null };
}

export async function runDoctor(options: DoctorOptions = {}): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];
  const recommendations: string[] = [];
  const hardware = await detectHardware();
  const gpuText =
    hardware.gpus.length > 0
      ? hardware.gpus.map((gpu) => `${gpu.name}${gpu.vramGb != null ? ` (${gpu.vramGb} GB)` : ""}`).join(", ")
      : "none detected (CPU only)";
  checks.push({
    id: "hardware",
    status: "ok",
    message: `${hardware.os} ${hardware.osVersion ?? ""} (${hardware.arch}) · ${hardware.cpu.model} · ${hardware.ramGb} GB RAM · GPU: ${gpuText}`,
  });
  if (hardware.gpus.length === 0) {
    recommendations.push(
      "No GPU detected: use short-chat with a small model first (for example `fieldllm bench --profiles short-chat --repeats 1`), and expect long-context prefill to be slow on CPU.",
    );
  }

  let runtimeSelection: { runtimes: DetectedRuntime[]; requestedLabel: string | null };
  try {
    runtimeSelection = await selectRuntimes(options);
  } catch (error) {
    checks.push({
      id: "runtime",
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    });
    runtimeSelection = { runtimes: [], requestedLabel: options.runtime ?? null };
  }

  const runtimes: DoctorRuntime[] = [];
  for (const runtime of runtimeSelection.runtimes) {
    const selectedModel =
      options.model ??
      (runtime.models.length === 1 ? runtime.models[0]! : null);
    const modelMeta =
      selectedModel !== null
        ? await fetchRuntimeModelMeta(runtime.name, runtime.baseUrl, selectedModel).catch(() => null)
        : null;
    const context = await fetchContextWindow(runtime, selectedModel);
    runtimes.push({
      ...runtime,
      selectedModel,
      modelMeta,
      contextWindow: context.contextWindow,
      contextSource: context.source,
    });
  }

  if (runtimes.length === 0) {
    checks.push({
      id: "runtime",
      status: "error",
      message: runtimeSelection.requestedLabel
        ? `No OpenAI-compatible server answered at ${runtimeSelection.requestedLabel}.`
        : "No local LLM runtime answered on the default ports.",
    });
    recommendations.push(
      runtimeSelection.requestedLabel
        ? "Check that the runtime is running and that --base-url ends with /v1, or inspect the startup logs."
        : `Start Ollama, LM Studio, llama.cpp server or vLLM, or pass --base-url <url>. Checked: ${RUNTIME_CANDIDATES.map((candidate) => `${candidate.name} (${candidate.baseUrl})`).join(", ")}.`,
    );
  } else {
    for (const runtime of runtimes) {
      checks.push({
        id: `runtime:${runtime.name}`,
        status: "ok",
        message: `${runtime.name}${runtime.version ? ` ${runtime.version}` : ""} reachable at ${runtime.baseUrl} with ${runtime.models.length} model(s).`,
      });
      if (runtime.models.length === 0) {
        checks.push({
          id: `models:${runtime.name}`,
          status: "warn",
          message: `No models are loaded on ${runtime.name}. Pull or load a model before benchmarking.`,
        });
        recommendations.push(
          "Load or pull at least one model in the runtime (for example `ollama pull llama3.2:1b`).",
        );
      } else if (runtime.selectedModel === null) {
        checks.push({
          id: `models:${runtime.name}`,
          status: "warn",
          message: `Multiple models are loaded on ${runtime.name}: ${runtime.models.join(", ")}. Pass --model <id> or select one in the CLI.`,
        });
        recommendations.push(
          `Pass \`--model <id>\` with one of: ${runtime.models.join(", ")}.`,
        );
      } else {
        if (!runtime.models.includes(runtime.selectedModel)) {
          checks.push({
            id: `model:${runtime.name}`,
            status: "warn",
            message: `Selected model "${runtime.selectedModel}" is not listed by ${runtime.baseUrl}/models.`,
          });
        } else {
          checks.push({
            id: `model:${runtime.name}`,
            status: "ok",
            message: `Selected model: ${runtime.selectedModel}${runtime.modelMeta?.quantization ? ` (${runtime.modelMeta.quantization})` : ""}.`,
          });
        }
      }

      const longContextTarget = PROFILES["long-context"].targetPromptTokens;
      if (runtime.contextWindow === null) {
        checks.push({
          id: `context:${runtime.name}`,
          status: "warn",
          message: `Could not determine the runtime context window for ${runtime.name}.`,
        });
        recommendations.push(
          `Verify the context window for ${runtime.name}: it should accept the ~${longContextTarget}-token long-context prompt without truncation (Ollama: OLLAMA_CONTEXT_LENGTH=8192 or num_ctx; llama.cpp: -c 16384; vLLM: --max-model-len 16384). See docs/runtimes.md.`,
        );
      } else if (runtime.contextWindow <= longContextTarget) {
        checks.push({
          id: `context:${runtime.name}`,
          status: "warn",
          message: `Context window ${runtime.contextWindow} tokens (${runtime.contextSource}) may be too small for the ~${longContextTarget}-token long-context prompt plus output budget.`,
        });
        recommendations.push(
          `Raise the ${runtime.name} context window above ${longContextTarget} tokens (for example 16384), or use --context-tokens with a smaller target and record it in --notes.`,
        );
      } else {
        checks.push({
          id: `context:${runtime.name}`,
          status: "ok",
          message: `Context window: ${runtime.contextWindow} tokens (${runtime.contextSource}).`,
        });
      }
    }
  }

  const firstRuntime = runtimes[0];
  const ready =
    firstRuntime !== undefined &&
    firstRuntime.selectedModel !== null &&
    firstRuntime.contextWindow !== null &&
    firstRuntime.contextWindow > PROFILES["long-context"].targetPromptTokens &&
    checks.every((check) => check.status !== "error");

  if (ready && firstRuntime) {
    recommendations.push(
      `Ready to benchmark: \`fieldllm bench --runtime ${firstRuntime.name} --model ${firstRuntime.selectedModel}\`.`,
    );
  }

  return {
    schemaVersion: "1",
    hardware,
    runtimes,
    selectedRuntime: firstRuntime?.name ?? null,
    selectedModel: firstRuntime?.selectedModel ?? null,
    contextWindow: firstRuntime?.contextWindow ?? null,
    ready,
    checks,
    recommendations: [...new Set(recommendations)],
  };
}
