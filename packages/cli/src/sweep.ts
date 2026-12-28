import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  PROFILES,
  type Hardware,
  type ModelInfo,
  type ProfileId,
  type ProfileResult,
  type Report,
  type RuntimeInfo,
} from "fieldllm-core";
import { benchProfile, warmupModel } from "./bench.js";
import { formatMs } from "./output.js";
import { buildReport } from "./report.js";
import { fetchRuntimeModelMeta, mergeModelMeta } from "./runtimes.js";
import { readdirSync, readFileSync } from "node:fs";
import { reportSchema, semanticReportProblems } from "fieldllm-core";

export interface SweepOptions {
  baseUrl: string;
  runtime: RuntimeInfo;
  hardware: Hardware;
  models: string[];
  profileIds: ProfileId[];
  outDir: string;
  repeats?: number;
  contextTokens?: number;
  reporter?: string | null;
  notes?: string | null;
  skipWarmup?: boolean;
  skipExisting?: boolean;
  force?: boolean;
  onProgress?: (message: string) => void;
}

export interface SweepModelResult {
  model: string;
  ok: boolean;
  skipped?: boolean;
  report?: Report;
  filePath?: string;
  error?: string;
}

export interface SweepOutcome {
  results: SweepModelResult[];
  reports: Report[];
  outDir: string;
}

function findExistingReport(
  outDir: string,
  modelId: string,
  runtimeName: string,
): { report: Report; filePath: string } | null {
  let entries: string[];
  try {
    entries = readdirSync(outDir)
      .filter((name) => name.endsWith(".json") && !name.startsWith("."))
      .sort();
  } catch {
    return null;
  }
  for (const entry of entries) {
    const filePath = path.join(outDir, entry);
    try {
      const parsed = reportSchema.safeParse(JSON.parse(readFileSync(filePath, "utf8")));
      if (!parsed.success) continue;
      if (semanticReportProblems(parsed.data).length > 0) continue;
      if (parsed.data.model.id === modelId && parsed.data.runtime.name === runtimeName) {
        return { report: parsed.data, filePath };
      }
    } catch {
      // Ignore unreadable or non-report JSON files in the output directory.
    }
  }
  return null;
}

export function buildSweepSummary(outcome: SweepOutcome): Record<string, unknown> {
  return {
    schemaVersion: 1,
    outDir: outcome.outDir,
    written: outcome.results.filter((result) => result.ok && !result.skipped).length,
    skipped: outcome.results.filter((result) => result.skipped).length,
    failed: outcome.results.filter((result) => !result.ok).length,
    results: outcome.results.map((result) => ({
      model: result.model,
      ok: result.ok,
      skipped: result.skipped ?? false,
      ...(result.report ? { reportId: result.report.id } : {}),
      ...(result.filePath ? { filePath: result.filePath } : {}),
      ...(result.error ? { error: result.error } : {}),
    })),
  };
}

/**
 * Runs the configured profiles for each model sequentially against one runtime
 * endpoint. Each model is warmed up once (unless skipWarmup), gets one report
 * file named `<id>.json` in outDir, and a failing model does not abort the sweep:
 * its error is recorded and the remaining models still run.
 */
export async function runSweep(options: SweepOptions): Promise<SweepOutcome> {
  const outDir = path.resolve(options.outDir);
  mkdirSync(outDir, { recursive: true });
  const progress = options.onProgress ?? (() => {});
  const results: SweepModelResult[] = [];

  for (let modelIndex = 0; modelIndex < options.models.length; modelIndex += 1) {
    const modelId = options.models[modelIndex] as string;
    progress(`model ${modelIndex + 1}/${options.models.length}: ${modelId}`);
    try {
      if (options.skipExisting) {
        const existing = findExistingReport(outDir, modelId, options.runtime.name);
        if (existing) {
          progress(`skipping ${modelId}: report already exists at ${existing.filePath}`);
          results.push({
            model: modelId,
            ok: true,
            skipped: true,
            report: existing.report,
            filePath: existing.filePath,
          });
          continue;
        }
      }
      const nativeMeta = await fetchRuntimeModelMeta(
        options.runtime.name,
        options.baseUrl,
        modelId,
      );
      const model: ModelInfo = {
        id: modelId,
        ...mergeModelMeta(modelId, nativeMeta),
      };

      if (!options.skipWarmup) {
        progress(`warming up ${modelId} (loads the model into memory; not recorded)…`);
        const warmup = await warmupModel(options.baseUrl, modelId);
        if (warmup.ok) {
          progress(`warm-up ok (${formatMs(warmup.totalMs)})`);
        } else {
          progress(`warm-up failed: ${warmup.error ?? "unknown error"} (continuing)`);
        }
      }

      const profileResults: ProfileResult[] = [];
      for (const profileId of options.profileIds) {
        const profile = PROFILES[profileId];
        const targetPromptTokens =
          profileId === "long-context" && options.contextTokens
            ? options.contextTokens
            : profile.targetPromptTokens;
        const repeats = options.repeats ?? profile.defaultRepeats;
        progress(
          `${modelId} · ${profile.label}: ~${targetPromptTokens} prompt tokens → up to ${profile.maxOutputTokens} output tokens × ${repeats} run(s)`,
        );
        const result = await benchProfile({
          baseUrl: options.baseUrl,
          model: modelId,
          profile: profileId,
          targetPromptTokens,
          maxOutputTokens: profile.maxOutputTokens,
          repeats,
          timeoutMs: profile.timeoutMs,
          onProgress: (message) => progress(`${modelId} · ${message}`),
        });
        profileResults.push(result);
      }

      const failedProfiles = profileResults.filter((result) => !result.runs.some((run) => run.ok));
      if (failedProfiles.length > 0) {
        const firstError = failedProfiles
          .flatMap((result) => result.runs)
          .find((run) => !run.ok)?.error;
        results.push({
          model: modelId,
          ok: false,
          error: `all runs failed for ${failedProfiles.map((result) => result.profile).join(", ")}: ${firstError ?? "unknown error"}`,
        });
        continue;
      }

      const report = buildReport({
        hardware: options.hardware,
        runtime: options.runtime,
        model,
        profiles: profileResults,
        reporter: options.reporter ?? null,
        notes: options.notes ?? null,
      });
      const filePath = path.join(outDir, `${report.id}.json`);
      if (existsSync(filePath) && !options.force) {
        results.push({
          model: modelId,
          ok: false,
          error: `refusing to overwrite ${filePath} (use --force)`,
        });
        continue;
      }
      writeFileSync(filePath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      results.push({ model: modelId, ok: true, report, filePath });
      progress(`wrote ${filePath}`);
    } catch (error) {
      results.push({
        model: modelId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    results,
    reports: results.flatMap((result) => (result.report ? [result.report] : [])),
    outDir,
  };
}
