import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { reportSchema, semanticReportProblems } from "@fieldllm/core";

export interface ValidateOptions {
  fieldOnly?: boolean;
}

export interface FileValidation {
  file: string;
  errors: string[];
}

export interface ValidationOutcome {
  files: number;
  valid: number;
  results: FileValidation[];
}

function collectFiles(target: string, collected: string[], results: FileValidation[]): void {
  let stats;
  try {
    stats = statSync(target);
  } catch {
    results.push({ file: target, errors: ["Path not found"] });
    return;
  }
  if (stats.isDirectory()) {
    const entries = readdirSync(target)
      .filter((name) => name.endsWith(".json") && !name.startsWith("."))
      .sort();
    for (const entry of entries) collected.push(path.join(target, entry));
  } else {
    collected.push(target);
  }
}

export function validatePaths(paths: string[], options: ValidateOptions = {}): ValidationOutcome {
  const files: string[] = [];
  const results: FileValidation[] = [];

  for (const target of paths) collectFiles(target, files, results);

  for (const file of files) {
    const errors: string[] = [];
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      results.push({
        file,
        errors: [`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`],
      });
      continue;
    }

    const parsed = reportSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push(`${issue.path.join(".") || "(root)"}: ${issue.message}`);
      }
      results.push({ file, errors });
      continue;
    }

    const report = parsed.data;
    if (path.basename(file) !== `${report.id}.json`) {
      errors.push(`File name must be ${report.id}.json (match the report id)`);
    }
    if (options.fieldOnly && report.source !== "field") {
      errors.push('source must be "field" for reports in data/reports');
    }
    errors.push(...semanticReportProblems(report));
    results.push({ file, errors });
  }

  const valid = results.filter((result) => result.errors.length === 0).length;
  return { files: results.length, valid, results };
}
