#!/usr/bin/env node
// Supply-chain guard for the packages we publish to npm.
//
// Fails CI if a change would:
//  - add install/lifecycle scripts (postinstall, prepare, prepack, publish, ...)
//  - add dependencies other than the reviewed allowlist, or non-registry specs
//  - override the publish registry / publish config
//  - ship files outside dist/, binaries outside dist/, native addons or .npmrc
//  - import bare modules outside node: builtins, relative files and the allowlist
//
// This is a tripwire, not a sandbox: maintainers can still deliberately update
// the allowlist below in a reviewed pull request. Keep this script small and
// boring so every change to it is easy to audit.
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXPECTED_REPO = "git+https://github.com/manustik/fieldllm.git";

const EXPECTED = {
  "packages/core": {
    name: "fieldllm-core",
    allowedDeps: ["zod"],
    expectedBins: {},
    allowedScripts: ["build", "test"],
  },
  "packages/cli": {
    name: "fieldllm",
    allowedDeps: ["fieldllm-core"],
    expectedBins: { fieldllm: "dist/index.js" },
    allowedScripts: ["build", "test"],
  },
};

const FORBIDDEN_KEYS = [
  "optionalDependencies",
  "peerDependencies",
  "bundledDependencies",
  "bundleDependencies",
  "overrides",
  "resolutions",
  "workspaces",
];

const problems = [];
function fail(file, message) {
  problems.push(`${file}: ${message}`);
}
function isSemverRange(spec) {
  // Only plain registry semver ranges: 0.1.0, ^0.1.0, ~0.1.0, >=0.1.0 <1.0.0, 0.1.x
  return /^[~^]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(spec) || /^\d+\.x$/.test(spec) || /^\d+\.\d+\.x$/.test(spec) || /^>=\d+\.\d+\.\d+(?:\s+<\d+\.\d+\.\d+)?$/.test(spec);
}
function packageNameFromSpecifier(specifier) {
  if (specifier.startsWith("@")) {
    const parts = specifier.split("/");
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
  }
  return specifier.split("/")[0];
}

// 1) Repo-level hygiene: no committed .npmrc that could redirect the registry or leak a token.
const rootNpmrc = path.join(root, ".npmrc");
if (existsSync(rootNpmrc)) fail(".npmrc", "do not commit .npmrc files (registry/token overrides)");

const rootPkgPath = path.join(root, "package.json");
if (existsSync(rootPkgPath)) {
  const rootPkg = JSON.parse(readFileSync(rootPkgPath, "utf8"));
  if (rootPkg.private !== true) fail("package.json", "the workspace root must stay private: true");
}

// 2) Every publishable package.
for (const [relativeDir, expected] of Object.entries(EXPECTED)) {
  const dir = path.join(root, relativeDir);
  const pkgPath = path.join(dir, "package.json");
  if (!existsSync(pkgPath)) {
    fail(relativeDir, "package.json is missing");
    continue;
  }
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const label = `${relativeDir}/package.json`;

  if (pkg.name !== expected.name) fail(label, `name must stay "${expected.name}" (got "${pkg.name}")`);
  if (pkg.private === true) fail(label, "must not be private: it is published to npm");
  if (pkg.license !== "MIT") fail(label, 'license must stay "MIT"');
  if (!pkg.repository || pkg.repository.url !== EXPECTED_REPO) {
    fail(label, `repository.url must be ${EXPECTED_REPO}`);
  }
  if (!pkg.engines || typeof pkg.engines.node !== "string") fail(label, "engines.node must be declared");

  if (!Array.isArray(pkg.files) || pkg.files.length !== 1 || pkg.files[0] !== "dist") {
    fail(label, 'files must be exactly ["dist"] (README/LICENSE/package.json are added by npm)');
  }

  const bins = pkg.bin ?? {};
  if (JSON.stringify(bins) !== JSON.stringify(expected.expectedBins)) {
    fail(label, `bin must stay ${JSON.stringify(expected.expectedBins)} (got ${JSON.stringify(bins)})`);
  }

  if (pkg.publishConfig) {
    const keys = Object.keys(pkg.publishConfig);
    const allowed = keys.length === 0 || (keys.length === 1 && keys[0] === "access" && pkg.publishConfig.access === "public");
    if (!allowed) fail(label, "publishConfig may only contain { \"access\": \"public\" }");
  }

  for (const key of FORBIDDEN_KEYS) {
    if (pkg[key] !== undefined && !(Array.isArray(pkg[key]) && pkg[key].length === 0)) {
      fail(label, `unexpected "${key}" field: dependencies must go through the reviewed allowlist`);
    }
  }

  const scripts = pkg.scripts ?? {};
  for (const [name, command] of Object.entries(scripts)) {
    if (!expected.allowedScripts.includes(name)) {
      fail(label, `script "${name}" is not allowed (allowed: ${expected.allowedScripts.join(", ")})`);
    }
    if (typeof command !== "string" || /(curl|wget|powershell|bash\s+-c|Invoke-)/i.test(command)) {
      fail(label, `script "${name}" looks suspicious`);
    }
  }

  const deps = pkg.dependencies ?? {};
  for (const [depName, spec] of Object.entries(deps)) {
    if (!expected.allowedDeps.includes(depName)) {
      fail(label, `dependency "${depName}" is not in the reviewed allowlist (${expected.allowedDeps.join(", ")})`);
    }
    const isWorkspaceInternal = depName === "fieldllm-core" && spec === "workspace:*";
    if (!isWorkspaceInternal && !isSemverRange(String(spec))) {
      fail(label, `dependency "${depName}" must use a plain registry semver range or workspace:* (got "${spec}")`);
    }
  }

  // 3) Package directory hygiene.
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules") continue;
    if (entry === ".npmrc" || entry === "binding.gyp" || entry.endsWith(".node")) {
      fail(relativeDir, `unexpected file "${entry}" in a publishable package directory`);
    }
  }

  // 4) Built output: only dist/, only expected extensions, no bare imports outside the allowlist.
  const dist = path.join(dir, "dist");
  if (!existsSync(dist) || !statSync(dist).isDirectory()) {
    fail(relativeDir, "dist/ is missing: run pnpm build before this check");
    continue;
  }
  const allowedImportRoots = new Set(["node:", ...expected.allowedDeps]);
  const walk = (current) => {
    for (const entry of readdirSync(current)) {
      const full = path.join(current, entry);
      const stats = lstatSync(full);
      const rel = path.relative(dir, full).split(path.sep).join("/");
      if (stats.isSymbolicLink()) {
        fail(rel, "symlinks are not allowed in dist/");
        continue;
      }
      if (stats.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(js|d\.ts|map)$/.test(entry)) {
        fail(rel, "unexpected file type in dist/ (only .js, .d.ts and .map are allowed)");
        continue;
      }
      if (!entry.endsWith(".js")) continue;
      const source = readFileSync(full, "utf8");
      const importRe = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["']([^"']+)["']/g;
      let match;
      while ((match = importRe.exec(source)) !== null) {
        const specifier = match[1];
        if (specifier.startsWith(".")) continue;
        const importRoot = specifier.startsWith("node:") ? "node:" : packageNameFromSpecifier(specifier);
        if (!allowedImportRoots.has(importRoot)) {
          fail(rel, `imports bare module "${specifier}" which is not allowlisted`);
        }
      }
    }
  };
  walk(dist);

  if (Object.keys(expected.expectedBins).length > 0) {
    const entryFile = path.join(dir, expected.expectedBins[Object.keys(expected.expectedBins)[0]]);
    if (!existsSync(entryFile)) fail(relativeDir, "bin entry file is missing after build");
    else if (!readFileSync(entryFile, "utf8").startsWith("#!/usr/bin/env node")) {
      fail(relativeDir, "bin entry must start with a node shebang");
    }
  }
}

if (problems.length > 0) {
  console.error("Publish safety check FAILED:\n");
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error("\nIf a change is intentional, update scripts/check-publish-safety.mjs in a reviewed PR.");
  process.exit(1);
}

console.log("Publish safety check passed:");
for (const [relativeDir, expected] of Object.entries(EXPECTED)) {
  console.log(`  - ${expected.name} (${relativeDir}) : files=["dist"], deps=[${expected.allowedDeps.join(", ")}], no lifecycle scripts`);
}
