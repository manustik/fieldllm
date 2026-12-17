import { z } from "zod";

export const SCHEMA_VERSION = 1 as const;

export const RUNTIME_NAMES = [
  "ollama",
  "lm-studio",
  "llama-cpp",
  "vllm",
  "mlx",
  "openai-compatible",
] as const;
export type RuntimeName = (typeof RUNTIME_NAMES)[number];

export const PROFILE_IDS = ["short-chat", "long-context"] as const;
export type ProfileId = (typeof PROFILE_IDS)[number];

const isoDateTime = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), "Invalid ISO 8601 datetime");

export const gpuSchema = z.object({
  name: z.string().min(1),
  vramGb: z.number().positive().nullable().optional(),
  driver: z.string().min(1).nullable().optional(),
  backend: z.enum(["cuda", "metal", "vulkan", "rocm", "cpu", "unknown"]).optional(),
});

export const hardwareSchema = z.object({
  os: z.enum(["windows", "macos", "linux", "other"]),
  osVersion: z.string().nullable().optional(),
  arch: z.string().min(1),
  cpu: z.object({
    model: z.string().min(1),
    logicalCores: z.number().int().positive(),
  }),
  ramGb: z.number().positive(),
  gpus: z.array(gpuSchema),
});

export const runSchema = z.object({
  ok: z.boolean(),
  error: z.string().nullable().optional(),
  ttftMs: z.number().nonnegative().nullable(),
  totalMs: z.number().nonnegative().nullable(),
  promptTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  prefillTokPerSec: z.number().nonnegative().nullable(),
  decodeTokPerSec: z.number().nonnegative().nullable(),
  usageSource: z.enum(["api", "estimated", "none"]),
});

export const profileSettingsSchema = z.object({
  targetPromptTokens: z.number().int().positive(),
  maxOutputTokens: z.number().int().positive(),
  repeats: z.number().int().positive(),
  temperature: z.literal(0),
});

export const profileSummarySchema = z.object({
  promptTokensMedian: z.number().nonnegative(),
  outputTokensMedian: z.number().nonnegative(),
  ttftMsMedian: z.number().nonnegative(),
  totalMsMedian: z.number().nonnegative(),
  prefillTokPerSecMedian: z.number().nonnegative().nullable(),
  decodeTokPerSecMedian: z.number().nonnegative().nullable(),
});

export const profileResultSchema = z.object({
  profile: z.enum(PROFILE_IDS),
  settings: profileSettingsSchema,
  summary: profileSummarySchema,
  runs: z.array(runSchema).min(1),
});

export const modelSchema = z.object({
  id: z.string().min(1),
  family: z.string().min(1).nullable().optional(),
  parametersB: z.number().positive().nullable().optional(),
  quantization: z.string().min(1).nullable().optional(),
  sizeGb: z.number().positive().nullable().optional(),
});

export const runtimeSchema = z.object({
  name: z.enum(RUNTIME_NAMES),
  version: z.string().min(1).nullable().optional(),
});

export const reportSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{2,119}$/, "id must be a lowercase slug (a-z, 0-9, dashes)"),
  createdAt: isoDateTime,
  source: z.enum(["field", "example"]),
  reporter: z.string().min(1).max(80).nullable().optional(),
  hardware: hardwareSchema,
  runtime: runtimeSchema,
  model: modelSchema,
  profiles: z.array(profileResultSchema).min(1),
  notes: z.string().max(2000).nullable().optional(),
});

export type Gpu = z.infer<typeof gpuSchema>;
export type Hardware = z.infer<typeof hardwareSchema>;
export type RunResult = z.infer<typeof runSchema>;
export type ProfileSettings = z.infer<typeof profileSettingsSchema>;
export type ProfileSummary = z.infer<typeof profileSummarySchema>;
export type ProfileResult = z.infer<typeof profileResultSchema>;
export type ModelInfo = z.infer<typeof modelSchema>;
export type RuntimeInfo = z.infer<typeof runtimeSchema>;
export type Report = z.infer<typeof reportSchema>;
