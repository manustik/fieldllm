import { RUNTIME_NAMES, type RuntimeName } from "fieldllm-core";

export interface RuntimeCandidate {
  name: RuntimeName;
  baseUrl: string;
  defaultPort: number;
}

export const RUNTIME_CANDIDATES: RuntimeCandidate[] = [
  { name: "ollama", baseUrl: "http://127.0.0.1:11434/v1", defaultPort: 11434 },
  { name: "lm-studio", baseUrl: "http://127.0.0.1:1234/v1", defaultPort: 1234 },
  { name: "llama-cpp", baseUrl: "http://127.0.0.1:8080/v1", defaultPort: 8080 },
  { name: "vllm", baseUrl: "http://127.0.0.1:8000/v1", defaultPort: 8000 },
];

export interface DetectedRuntime {
  name: RuntimeName;
  baseUrl: string;
  version: string | null;
  models: string[];
}

export interface ModelMeta {
  family?: string | null;
  parametersB?: number | null;
  quantization?: string | null;
  sizeGb?: number | null;
}

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

async function fetchJson<T>(url: string, timeoutMs: number): Promise<T | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

async function listModels(baseUrl: string, timeoutMs: number): Promise<string[] | null> {
  const data = await fetchJson<{ data?: Array<{ id?: unknown }> }>(`${baseUrl}/models`, timeoutMs);
  if (!data || !Array.isArray(data.data)) return null;
  return data.data
    .map((entry) => entry.id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

function parseVersionPayload(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const data = JSON.parse(trimmed) as Record<string, unknown>;
      for (const key of ["version", "server_version", "build_info"]) {
        const value = data[key];
        if (typeof value === "string" && value.trim()) return value.trim();
      }
      return null;
    } catch {
      return null;
    }
  }
  if (trimmed.length > 120 || /[<>\r\n]/.test(trimmed)) return null;
  return trimmed;
}

async function fetchText(url: string, timeoutMs: number): Promise<string | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

function runtimeOrigin(baseUrl: string): string | null {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return null;
  }
}

async function fetchOllamaVersion(baseUrl: string): Promise<string | null> {
  const origin = runtimeOrigin(baseUrl);
  if (!origin) return null;
  const data = await fetchJson<{ version?: unknown }>(`${origin}/api/version`, 1500);
  return typeof data?.version === "string" ? data.version : null;
}

async function fetchVllmVersion(baseUrl: string): Promise<string | null> {
  const origin = runtimeOrigin(baseUrl);
  if (!origin) return null;
  const text = await fetchText(`${origin}/version`, 1500);
  return text === null ? null : parseVersionPayload(text);
}

async function fetchLlamaCppVersion(baseUrl: string): Promise<string | null> {
  const origin = runtimeOrigin(baseUrl);
  if (!origin) return null;
  const data = await fetchJson<Record<string, unknown>>(`${origin}/props`, 1500);
  if (!data) return null;
  for (const key of ["build_info", "version", "server_version"]) {
    const value = data[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

/** Best-effort native runtime version lookup for runtimes with a documented endpoint. */
export async function fetchRuntimeVersion(
  name: RuntimeName,
  baseUrl: string,
): Promise<string | null> {
  if (name === "ollama") return fetchOllamaVersion(baseUrl);
  if (name === "vllm") return fetchVllmVersion(baseUrl);
  if (name === "llama-cpp") return fetchLlamaCppVersion(baseUrl);
  return null;
}

export async function probeRuntime(
  name: RuntimeName,
  baseUrl: string,
  timeoutMs = 1500,
): Promise<DetectedRuntime | null> {
  const normalized = normalizeBaseUrl(baseUrl);
  const models = await listModels(normalized, Math.max(timeoutMs, 1200));
  if (models === null) return null;
  const version = await fetchRuntimeVersion(name, normalized);
  return { name, baseUrl: normalized, version, models };
}

export async function detectRuntimes(timeoutMs = 1200): Promise<DetectedRuntime[]> {
  const probed = await Promise.all(
    RUNTIME_CANDIDATES.map((candidate) => probeRuntime(candidate.name, candidate.baseUrl, timeoutMs)),
  );
  return probed.filter((runtime): runtime is DetectedRuntime => runtime !== null);
}

export function parseRuntimeName(value: string): RuntimeName {
  if ((RUNTIME_NAMES as readonly string[]).includes(value)) return value as RuntimeName;
  throw new Error(`Unknown runtime "${value}". Valid runtimes: ${RUNTIME_NAMES.join(", ")}`);
}

export function guessRuntimeName(baseUrl: string): RuntimeName {
  try {
    const url = new URL(baseUrl);
    const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
    const match = RUNTIME_CANDIDATES.find((candidate) => candidate.defaultPort === port);
    return match?.name ?? "openai-compatible";
  } catch {
    return "openai-compatible";
  }
}

export interface ResolveRuntimeOptions {
  runtime?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

/** Finds a runtime endpoint without choosing a model (used by `sweep`, which benchmarks several models). */
export async function resolveRuntime(options: ResolveRuntimeOptions): Promise<DetectedRuntime> {
  const timeoutMs = options.timeoutMs ?? 1500;

  if (options.baseUrl) {
    const baseUrl = normalizeBaseUrl(options.baseUrl);
    const name = options.runtime ? parseRuntimeName(options.runtime) : guessRuntimeName(baseUrl);
    const target = await probeRuntime(name, baseUrl, timeoutMs);
    if (!target) {
      throw new Error(
        `Could not reach an OpenAI-compatible server at ${baseUrl}. Check that the runtime is running and that the URL ends with /v1.`,
      );
    }
    return target;
  }

  if (options.runtime) {
    const name = parseRuntimeName(options.runtime);
    const candidate = RUNTIME_CANDIDATES.find((entry) => entry.name === name);
    if (!candidate) {
      throw new Error(`Runtime "${name}" needs an explicit --base-url <url>.`);
    }
    const target = await probeRuntime(name, candidate.baseUrl, timeoutMs);
    if (!target) {
      throw new Error(
        `No ${name} server answered at ${candidate.baseUrl}. Start it or pass --base-url <url>.`,
      );
    }
    return target;
  }

  const detected = await detectRuntimes(timeoutMs);
  if (detected.length === 0) {
    throw new Error(
      [
        "No local LLM runtime found.",
        "Start one of these and try again:",
        ...RUNTIME_CANDIDATES.map((candidate) => `  - ${candidate.name}: ${candidate.baseUrl}`),
        "Or pass --base-url <url> for any OpenAI-compatible server.",
      ].join("\n"),
    );
  }
  return detected[0] as DetectedRuntime;
}

export interface ResolveTargetOptions extends ResolveRuntimeOptions {
  model?: string;
}

export type ResolvedTarget = DetectedRuntime & { model: string };

export async function resolveTarget(options: ResolveTargetOptions): Promise<ResolvedTarget> {
  const target = await resolveRuntime(options);

  let model = options.model;
  if (!model) {
    if (target.models.length === 1) {
      model = target.models[0] as string;
    } else if (target.models.length === 0) {
      throw new Error(
        `No models are available at ${target.baseUrl}. Load or pull a model first (for example: ollama pull llama3.2:3b).`,
      );
    } else {
      throw new Error(
        `Multiple models are available at ${target.baseUrl}. Pass --model <id>. Available: ${target.models.join(", ")}`,
      );
    }
  }

  return { ...target, model };
}

interface OllamaTag {
  name?: string;
  model?: string;
  size?: number;
  details?: {
    family?: string;
    parameter_size?: string;
    quantization_level?: string;
  };
}

function parseParameterSize(value: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*B$/i.exec(value.trim());
  if (!match?.[1]) return null;
  const size = Number(match[1]);
  return Number.isFinite(size) && size > 0 ? size : null;
}

export async function fetchOllamaMeta(baseUrl: string, modelId: string): Promise<ModelMeta | null> {
  let origin: string;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    return null;
  }
  const data = await fetchJson<{ models?: OllamaTag[] }>(`${origin}/api/tags`, 2000);
  if (!data?.models) return null;
  const normalize = (value: string): string => value.replace(/:latest$/, "");
  const entry = data.models.find(
    (item) =>
      item.name === modelId ||
      item.model === modelId ||
      (typeof item.name === "string" && normalize(item.name) === normalize(modelId)) ||
      (typeof item.model === "string" && normalize(item.model) === normalize(modelId)),
  );
  if (!entry) return null;

  const meta: ModelMeta = {};
  if (entry.details?.family) meta.family = entry.details.family;
  if (entry.details?.parameter_size) {
    const parametersB = parseParameterSize(entry.details.parameter_size);
    if (parametersB !== null) meta.parametersB = parametersB;
  }
  if (entry.details?.quantization_level) meta.quantization = entry.details.quantization_level;
  if (typeof entry.size === "number" && entry.size > 0) {
    meta.sizeGb = Math.round((entry.size / 1024 ** 3) * 10) / 10;
  }
  return meta;
}

interface LmStudioModel {
  id?: unknown;
  arch?: unknown;
  quantization?: unknown;
}

/**
 * Reads model metadata from LM Studio's native REST API (`/api/v0/models`).
 * Best-effort: returns null when the endpoint is missing, unreachable, returns
 * an unexpected shape, or does not list this model.
 */
export async function fetchLmStudioMeta(baseUrl: string, modelId: string): Promise<ModelMeta | null> {
  let origin: string;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    return null;
  }
  const data = await fetchJson<{ data?: LmStudioModel[] }>(`${origin}/api/v0/models`, 2000);
  if (!data || !Array.isArray(data.data)) return null;
  const entries = data.data.filter(
    (item): item is LmStudioModel => Boolean(item) && typeof item === "object",
  );
  const normalizedId = modelId.toLowerCase();
  const entry =
    entries.find((item) => item.id === modelId) ??
    entries.find(
      (item) => typeof item.id === "string" && item.id.toLowerCase() === normalizedId,
    );
  if (!entry) return null;

  const meta: ModelMeta = {};
  if (typeof entry.arch === "string" && entry.arch.trim()) meta.family = entry.arch.trim();
  if (typeof entry.quantization === "string" && entry.quantization.trim()) {
    meta.quantization = entry.quantization.trim();
  }
  return meta;
}

/** Fetches runtime-native model metadata when supported, falling back silently on errors. */
export async function fetchRuntimeModelMeta(
  runtime: RuntimeName,
  baseUrl: string,
  modelId: string,
): Promise<ModelMeta | null> {
  try {
    if (runtime === "ollama") return await fetchOllamaMeta(baseUrl, modelId);
    if (runtime === "lm-studio") return await fetchLmStudioMeta(baseUrl, modelId);
  } catch {
    return null;
  }
  return null;
}

/** Best-effort metadata inferred from identifiers such as "qwen2.5-coder:7b-instruct-q4_K_M". */
export function inferModelMeta(modelId: string): ModelMeta {
  const lastSegment = modelId.split("/").pop() ?? modelId;
  const family = lastSegment.split(":")[0] ?? lastSegment;
  const meta: ModelMeta = { family: family || null };

  const params = /(?:^|[:\-_])(\d+(?:\.\d+)?)b(?=$|[:\-_])/i.exec(modelId);
  if (params?.[1]) {
    const parametersB = Number(params[1]);
    if (Number.isFinite(parametersB) && parametersB > 0) meta.parametersB = parametersB;
  }
  const quant = /\b(iq\d_[a-z0-9_]+|q\d(?:_[a-z0-9]+)+|f16|bf16|fp16)\b/i.exec(modelId);
  if (quant?.[1]) meta.quantization = quant[1].toUpperCase();
  return meta;
}

/** Merges runtime-native metadata over the best-effort identifier inference. */
export function mergeModelMeta(modelId: string, nativeMeta: ModelMeta | null): ModelMeta {
  const inferred = inferModelMeta(modelId);
  return {
    family: nativeMeta?.family ?? inferred.family ?? null,
    parametersB: nativeMeta?.parametersB ?? inferred.parametersB ?? null,
    quantization: nativeMeta?.quantization ?? inferred.quantization ?? null,
    sizeGb: nativeMeta?.sizeGb ?? inferred.sizeGb ?? null,
  };
}
