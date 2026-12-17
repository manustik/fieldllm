import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reportSchema, type Report } from "@fieldllm/core";

/**
 * Resolves a dataset directory both when running from source (Astro dev, where
 * import.meta.url points at site/src/lib) and from the bundled SSR build (where
 * cwd is site/ or the repository root).
 */
function resolveDataDir(name: "reports" | "examples"): string {
  const candidates = [
    path.resolve(process.cwd(), "..", "data", name), // cwd = site/
    path.resolve(process.cwd(), "data", name), // cwd = repository root
    fileURLToPath(new URL(`../../../data/${name}`, import.meta.url)), // source fallback
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? (candidates[0] as string);
}

const dataDirs = [resolveDataDir("reports")];

// Handy while developing the site before the first real reports exist:
//   FIELDLLM_INCLUDE_EXAMPLES=1 pnpm build:site
if (__FIELDLLM_INCLUDE_EXAMPLES__) {
  dataDirs.push(resolveDataDir("examples"));
}

function readReportsFrom(dir: string): Report[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".json") && !file.startsWith("."))
    .map((file) => {
      const raw: unknown = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
      return reportSchema.parse(raw);
    });
}

export function loadReports(): Report[] {
  const reports = dataDirs.flatMap(readReportsFrom);
  const unique = new Map(reports.map((report) => [report.id, report]));
  return [...unique.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
