import type { Report } from "./schema.js";

/**
 * Semantic checks that go beyond shape validation. Returns a list of
 * human-readable problems (empty when the report is fine).
 */
export function semanticReportProblems(report: Report): string[] {
  const problems: string[] = [];
  const seenProfiles = new Set<string>();

  for (const profileResult of report.profiles) {
    const { profile, runs } = profileResult;
    if (seenProfiles.has(profile)) {
      problems.push(`profiles: profile "${profile}" appears more than once`);
    }
    seenProfiles.add(profile);

    const okRuns = runs.filter((run) => run.ok);
    if (okRuns.length === 0) {
      problems.push(`profiles.${profile}: at least one successful run is required`);
    }
    runs.forEach((run, index) => {
      if (run.ok) {
        if (run.ttftMs == null || run.totalMs == null) {
          problems.push(`profiles.${profile}.runs.${index}: successful run needs ttftMs and totalMs`);
        }
        if (run.promptTokens == null || run.outputTokens == null) {
          problems.push(
            `profiles.${profile}.runs.${index}: successful run needs promptTokens and outputTokens`,
          );
        }
        if (run.usageSource === "none") {
          problems.push(`profiles.${profile}.runs.${index}: successful run needs a usageSource`);
        }
      } else if (run.error == null || run.error.trim() === "") {
        problems.push(`profiles.${profile}.runs.${index}: failed run needs an error message`);
      }
    });
    if (profileResult.settings.repeats !== runs.length) {
      problems.push(
        `profiles.${profile}: settings.repeats (${profileResult.settings.repeats}) does not match runs.length (${runs.length})`,
      );
    }
  }

  return problems;
}
