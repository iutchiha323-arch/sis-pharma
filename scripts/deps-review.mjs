// Dependency review (task 2.9.2.2).
//   node scripts/deps-review.mjs check [--strict-licenses]
//   node scripts/deps-review.mjs write-doc --date YYYY-MM-DD [--audit-all FILE] [--audit-prod FILE]
//
// Every DIRECT dependency (npm: dependencies, devDependencies, optionalDependencies, peerDependencies of every workspace package;
// Gradle: the dependency lines of every build.gradle) must be listed in docs/security/dependency-review.json with the exact
// version range in use, an allowed license and a reason. Adding a dependency, or changing its range, therefore means editing
// that file in the same commit, and a reviewer sees it. `check` fails otherwise.
// What is NOT covered (said plainly): transitive dependencies (pnpm audit looks at those), Gradle plugins without a version,
// and anything outside apps/ and packages/.
// Output rules: nothing here prints a dependency spec that is not a plain version range, because a URL spec may carry a token.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const DEP_SECTIONS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
export const MANIFEST_PATH = "docs/security/dependency-review.json";
export const DOC_PATH = "docs/security/DEPENDENCIES.md";

const SKIP_DIRS = new Set(["node_modules", ".git", "build", ".gradle", ".expo", "dist", "coverage"]);
const GENERATED_ANDROID = "apps/mobile/android"; // created by `expo prebuild`, gitignored, full of dependencies that are not ours
const GRADLE_CONFIGS = "api|implementation|compileOnly|runtimeOnly|annotationProcessor|kapt|ksp|testImplementation|androidTestImplementation|debugImplementation|releaseImplementation|classpath";

// ------------------------------------------------------------------ collecting what the repository uses

/** packages: [{ dir, json }]. Returns the direct dependencies, except links between our own workspace packages. */
export function collectDirect(packages) {
  const own = new Set(packages.map((p) => p.json.name).filter((n) => typeof n === "string"));
  const found = [];
  for (const { dir, json } of packages) {
    for (const section of DEP_SECTIONS) {
      const block = json[section];
      if (block === undefined) continue;
      if (typeof block !== "object" || block === null || Array.isArray(block)) {
        found.push({ ecosystem: "npm", name: section, spec: "", section, dir, malformed: true });
        continue;
      }
      for (const [name, spec] of Object.entries(block)) {
        if (typeof spec === "string" && spec.startsWith("workspace:") && own.has(name)) continue;
        found.push({ ecosystem: "npm", name, spec: typeof spec === "string" ? spec : "", section, dir, malformed: typeof spec !== "string" });
      }
    }
  }
  return found;
}

/** Direct dependencies and versioned plugins of one build.gradle (or .kts). Lines it cannot read are reported, never skipped. */
export function collectGradle(text, dir) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const found = [];
  const configLine = new RegExp(`^\\s*(${GRADLE_CONFIGS})\\b(.*)$`);
  const notation = /^\s*\(?\s*(?:(?:enforcedPlatform|platform)\s*\(\s*)?["']([^"':\s]+):([^"':\s]+)(?::([^"'\s]+))?["']/;
  for (const line of code.split("\n")) {
    const m = configLine.exec(line);
    if (!m) continue;
    const rest = m[2] ?? "";
    if (/^\s*\(?\s*project\s*\(/.test(rest)) continue; // another module of this build, not a dependency
    const n = notation.exec(rest);
    if (n) found.push({ ecosystem: "gradle", name: `${n[1]}:${n[2]}`, spec: n[3] ?? "", section: m[1], dir });
    else found.push({ ecosystem: "gradle", name: "(unreadable dependency line)", spec: "", section: m[1], dir, unparsed: true });
  }
  const plugin = /\bid\s*\(?\s*["']([^"']+)["']\s*\)?\s+version\s+["']([^"']+)["']/g;
  for (let p = plugin.exec(code); p; p = plugin.exec(code)) {
    found.push({ ecosystem: "gradle", name: `plugin:${p[1]}`, spec: p[2], section: "plugin", dir });
  }
  return found;
}

// ------------------------------------------------------------------ the review itself

const NON_REGISTRY = /^(npm:|git\+|git:|git@|github:|gitlab:|bitbucket:|gist:|https?:|file:|link:|portal:|workspace:|[^@\s][^\s]*\/[^\s]+$)/i;

/** True only for a range like ^1.2.3, ~1.2, 1.2.3, >=1 <2: something that resolves from the registry and says which versions. */
export function isPlainRange(spec) {
  return typeof spec === "string" && !NON_REGISTRY.test(spec) && /\d/.test(spec);
}

/** @returns {Array<{code: string, name: string, detail: string}>} sorted, deterministic */
export function reviewDependencies(found, manifest) {
  const problems = [];
  const add = (code, name, detail) => problems.push({ code, name, detail });

  if (typeof manifest !== "object" || manifest === null || !Array.isArray(manifest.dependencies)
    || !Array.isArray(manifest.policy?.allowedLicenses)) {
    add("malformed_manifest", MANIFEST_PATH, "needs policy.allowedLicenses and a dependencies array");
    return problems;
  }
  const allowed = new Set(manifest.policy.allowedLicenses);
  const entries = new Map();
  for (const e of manifest.dependencies) {
    const label = typeof e?.name === "string" ? e.name : "(entry without a name)";
    if (typeof e !== "object" || e === null || typeof e.name !== "string" || (e.ecosystem !== "npm" && e.ecosystem !== "gradle")) {
      add("malformed_manifest", label, "an entry needs a name and an ecosystem of npm or gradle");
      continue;
    }
    const key = `${e.ecosystem}:${e.name}`;
    if (entries.has(key)) { add("duplicate_entry", e.name, "listed twice"); continue; }
    entries.set(key, e);
    if (!Array.isArray(e.specs) || e.specs.length === 0 || e.specs.some((s) => typeof s !== "string" || s === "")) add("malformed_manifest", e.name, "specs must be a non-empty list of version ranges");
    if (typeof e.license !== "string" || !allowed.has(e.license)) add("license_not_allowed", e.name, `license is not in policy.allowedLicenses: ${typeof e.license === "string" ? e.license : "(none)"}`);
    if (typeof e.reason !== "string" || e.reason.trim().length < 10) add("missing_reason", e.name, "a reason of at least 10 characters is required");
    if (e.scope !== "runtime" && e.scope !== "dev" && e.scope !== "native") add("malformed_manifest", e.name, "scope must be runtime, dev or native");
  }

  const used = new Set();
  for (const f of found) {
    if (f.malformed || f.unparsed) { add("unreadable_dependency", f.name, `could not be read (${f.section} in ${f.dir})`); continue; }
    const seenKey = `${f.ecosystem}:${f.name}`;
    if (entries.has(seenKey)) used.add(seenKey); // a refused spec is one problem, not also "unused"
    if (f.ecosystem === "npm" && NON_REGISTRY.test(f.spec)) { add("non_registry_spec", f.name, `${f.section} in ${f.dir} does not come from the registry as a plain version range`); continue; }
    const floating = !/\d/.test(f.spec) || (f.ecosystem === "gradle" && /[+*]|latest|SNAPSHOT/i.test(f.spec));
    if (floating) { add("floating_spec", f.name, `${f.section} in ${f.dir} does not pin a version range`); continue; }
    const entry = entries.get(seenKey);
    if (!entry) { add("unreviewed_dependency", f.name, `${f.section} in ${f.dir}: add it to ${MANIFEST_PATH} with license and reason`); continue; }
    if (Array.isArray(entry.specs) && !entry.specs.includes(f.spec)) add("unreviewed_spec", f.name, `range ${f.spec} (${f.section} in ${f.dir}) is not in the reviewed list`);
  }
  for (const [key, e] of entries) if (!used.has(key)) add("unused_entry", e.name, "reviewed but no longer used: remove it from the manifest");

  return problems.sort((a, b) => (a.code + a.name).localeCompare(b.code + b.name));
}

/** The license a package.json declares, as one string, or null. */
export function licenseOf(pkg) {
  if (pkg === null || typeof pkg !== "object") return null;
  if (typeof pkg.license === "string") return pkg.license.trim();
  if (pkg.license && typeof pkg.license.type === "string") return pkg.license.type.trim();
  if (Array.isArray(pkg.licenses) && pkg.licenses.length > 0) {
    const names = pkg.licenses.map((l) => (typeof l === "string" ? l : l?.type)).filter((x) => typeof x === "string");
    return names.length > 0 ? names.join(" OR ") : null;
  }
  return null;
}

/** Compares the license written in the manifest with the one the INSTALLED package declares. readInstalled(dir, name) returns a package.json object or null. */
export function verifyInstalledLicenses(found, manifest, readInstalled) {
  const byName = new Map(manifest.dependencies.filter((e) => e.ecosystem === "npm").map((e) => [e.name, e]));
  const problems = [];
  const unverified = new Set();
  let verified = 0;
  const seen = new Set();
  for (const f of found) {
    if (f.ecosystem !== "npm" || f.malformed) continue;
    const entry = byName.get(f.name);
    if (!entry) continue;
    const key = `${f.dir}|${f.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pkg = readInstalled(f.dir, f.name);
    if (pkg === null) { unverified.add(f.name); continue; }
    const declared = licenseOf(pkg);
    if (declared === entry.license) verified++;
    else problems.push({ code: "license_mismatch", name: f.name, detail: `installed package declares ${declared ?? "(nothing)"}, the manifest says ${entry.license}` });
  }
  return { problems, verified, unverified: [...unverified].sort() };
}

// ------------------------------------------------------------------ lockfile and audit (for the document)

/** Resolved versions of direct dependencies from pnpm-lock.yaml (v9): Map "importer|name" -> { specifier, version }. */
export function parseLockImporters(text) {
  const out = new Map();
  let inImporters = false;
  let importer = "";
  let name = "";
  for (const line of text.split("\n")) {
    if (/^\S/.test(line)) { inImporters = line.startsWith("importers:"); continue; }
    if (!inImporters) continue;
    let m;
    if ((m = /^ {2}(\S.*):\s*$/.exec(line))) { importer = m[1].replace(/^['"]|['"]$/g, ""); name = ""; }
    else if ((m = /^ {6}(\S.*):\s*$/.exec(line))) { name = m[1].replace(/^['"]|['"]$/g, ""); }
    else if (name && (m = /^ {8}specifier:\s*(.+)$/.exec(line))) {
      const key = `${importer}|${name}`;
      out.set(key, { ...(out.get(key) ?? {}), specifier: m[1].trim().replace(/^['"]|['"]$/g, "") });
    } else if (name && (m = /^ {8}version:\s*(.+)$/.exec(line))) {
      const key = `${importer}|${name}`;
      out.set(key, { ...(out.get(key) ?? {}), version: m[1].trim().replace(/^['"]|['"]$/g, "").split("(")[0] });
    }
  }
  return out;
}

const clean = (s, max = 120) => String(s ?? "").replace(/[\r\n|`]+/g, " ").trim().slice(0, max);

/** Parses the JSON printed by `pnpm audit --json`. Never throws. Registry text is cleaned before it can reach the document. */
export function parseAudit(text) {
  if (typeof text !== "string" || text.trim() === "") return { status: "failed", reason: "no_output" };
  let obj;
  try { obj = JSON.parse(text); } catch { return { status: "failed", reason: "unparseable_output" }; }
  if (obj && typeof obj === "object" && obj.error) {
    const code = typeof obj.error.code === "string" && /^[A-Z0-9_]{3,60}$/.test(obj.error.code) ? obj.error.code : "ERR_UNKNOWN";
    return { status: "failed", reason: code };
  }
  const v = obj?.metadata?.vulnerabilities;
  if (!v || typeof v !== "object") return { status: "failed", reason: "unexpected_format" };
  const counts = {};
  for (const k of ["info", "low", "moderate", "high", "critical"]) counts[k] = Number.isInteger(v[k]) ? v[k] : 0;
  const advisories = Object.values(obj.advisories ?? {}).map((a) => ({
    module: clean(a?.module_name, 80), severity: clean(a?.severity, 12), title: clean(a?.title),
    id: clean(a?.github_advisory_id ?? a?.id, 40), patched: clean(a?.patched_versions, 60),
  })).sort((a, b) => (a.module + a.id).localeCompare(b.module + b.id));
  return { status: "ok", counts, advisories };
}

function auditSection(title, command, audit) {
  const lines = [`### ${title}`, "", `Command: \`${command}\``, ""];
  if (audit.status !== "ok") {
    lines.push(`**NOT RUN / FAILED** (${audit.reason}). This is not a clean result: nothing was verified by this command.`, "");
    return lines;
  }
  const c = audit.counts;
  const total = c.info + c.low + c.moderate + c.high + c.critical;
  lines.push(`Result: ${total === 0 ? "no known vulnerabilities" : `${total} advisories`} (critical ${c.critical}, high ${c.high}, moderate ${c.moderate}, low ${c.low}, info ${c.info}).`, "");
  if (audit.advisories.length > 0) {
    lines.push("| Package | Severity | Advisory | Patched in |", "|---|---|---|---|");
    for (const a of audit.advisories) lines.push(`| ${a.module} | ${a.severity} | ${a.id} ${a.title} | ${a.patched || "-"} |`);
    lines.push("");
  }
  return lines;
}

/** The document. Deterministic for the same input (the date is passed in). */
export function renderDoc({ manifest, found, lock, audit, date }) {
  const lines = [
    "# Dependency review (task 2.9.2.2)", "",
    `Generated ${date} by \`node scripts/deps-review.mjs write-doc\` from \`${MANIFEST_PATH}\`, the workspace \`package.json\` files and \`pnpm-lock.yaml\`. Do not edit by hand.`, "",
    "## Rule",
    `Every direct dependency must be listed in \`${MANIFEST_PATH}\` with its exact version range, an allowed license and a reason. \`pnpm check:deps\` (part of \`pnpm test\`) fails if a dependency is added, if a range changes without being reviewed, if a dependency is not from the registry as a plain version range, if a license is outside the policy, or if an entry is no longer used. When it fails, edit the manifest in the same commit so the change is seen in review.`, "",
    `Allowed licenses: ${manifest.policy.allowedLicenses.join(", ")}. Anything else needs an explicit owner decision and a policy change.`, "",
    "## What the check does not cover",
    "- Transitive dependencies: only `pnpm audit` (below) looks at those.",
    "- Gradle plugins without a version (built into Android and Expo) and Gradle dependencies the build adds by itself.",
    "- Files outside `apps/` and `packages/`; the GitHub Actions in `.github/workflows` (pinned by major version only).",
    "- npm licenses are compared with the license declared by the INSTALLED package. The Gradle license comes from the POM, checked once by `scripts/verify-argon2-lib.py` (docs/security/ARGON2ID-LIBRARY.md).", "",
    "## Direct dependencies", "",
    "| Name | Kind | Ranges in use | Resolved | License | Why it is here |", "|---|---|---|---|---|---|",
  ];
  const entries = [...manifest.dependencies].sort((a, b) => (a.ecosystem + a.name).localeCompare(b.ecosystem + b.name));
  for (const e of entries) {
    const users = found.filter((f) => f.ecosystem === e.ecosystem && f.name === e.name);
    let resolved = new Set();
    if (e.ecosystem === "npm") {
      for (const u of users) {
        const hit = lock.get(`${u.dir}|${e.name}`);
        if (hit?.version) resolved.add(hit.version);
      }
    } else resolved = new Set(e.specs);
    const where = [...new Set(users.map((u) => u.dir))].sort().join(", ");
    lines.push(`| \`${e.name}\` | ${e.scope} (${where || "unused"}) | ${e.specs.map((s) => `\`${s}\``).join(", ")} | ${[...resolved].sort().join(", ") || "-"} | ${e.license} | ${clean(e.reason, 400)} |`);
  }
  lines.push("", "## pnpm audit", "", `Run on ${date}. Records what the registry knew on that day; it must be repeated before each release (task 12.4).`, "");
  lines.push(...auditSection("All dependencies", "pnpm audit --json", audit.all));
  lines.push(...auditSection("Production dependencies only", "pnpm audit --prod --json", audit.prod));
  return `${lines.join("\n")}\n`;
}

// ------------------------------------------------------------------ the repository on disk

function readJson(path) { return JSON.parse(readFileSync(path, "utf8")); }

function workspaceDirs(root) {
  const dirs = ["."];
  const yaml = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  for (const line of yaml.split("\n")) {
    const m = /^\s*-\s*["']?([^"'\s]+)["']?\s*$/.exec(line);
    if (!m) continue;
    const pattern = m[1];
    if (pattern.endsWith("/*")) {
      const base = pattern.slice(0, -2);
      if (!existsSync(join(root, base))) continue;
      for (const name of readdirSync(join(root, base)).sort()) {
        if (existsSync(join(root, base, name, "package.json"))) dirs.push(`${base}/${name}`);
      }
    } else if (existsSync(join(root, pattern, "package.json"))) dirs.push(pattern);
  }
  return dirs;
}

function gradleFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      if (SKIP_DIRS.has(name)) continue;
      const full = join(dir, name);
      const rel = relative(root, full).split(sep).join("/");
      if (rel === GENERATED_ANDROID) continue;
      if (statSync(full).isDirectory()) walk(full);
      else if (/^build\.gradle(\.kts)?$/.test(name)) out.push(rel);
    }
  };
  for (const top of ["apps", "packages"]) if (existsSync(join(root, top))) walk(join(root, top));
  return out;
}

export function scanRepository(root) {
  const packages = workspaceDirs(root).map((dir) => ({ dir, json: readJson(join(root, dir, "package.json")) }));
  const found = collectDirect(packages);
  for (const file of gradleFiles(root)) found.push(...collectGradle(readFileSync(join(root, file), "utf8"), dirname(file)));
  return found;
}

export function readInstalledFrom(root) {
  return (dir, name) => {
    const path = join(root, dir, "node_modules", ...name.split("/"), "package.json");
    try { return readJson(path); } catch { return null; }
  };
}

export function checkRepository(root, { strictLicenses = false } = {}) {
  const manifest = readJson(join(root, MANIFEST_PATH));
  const found = scanRepository(root);
  const problems = reviewDependencies(found, manifest);
  const docPath = join(root, DOC_PATH);
  if (!existsSync(docPath)) problems.push({ code: "missing_document", name: DOC_PATH, detail: "run: node scripts/deps-review.mjs write-doc" });
  else {
    const doc = readFileSync(docPath, "utf8");
    for (const e of manifest.dependencies ?? []) {
      if (typeof e?.name === "string" && !doc.includes(`\`${e.name}\``)) problems.push({ code: "stale_document", name: e.name, detail: `${DOC_PATH} does not list it: regenerate with write-doc` });
    }
  }
  let licenses = { verified: 0, unverified: [] };
  if (Array.isArray(manifest.dependencies)) {
    const result = verifyInstalledLicenses(found, manifest, readInstalledFrom(root));
    problems.push(...result.problems);
    licenses = { verified: result.verified, unverified: result.unverified };
    if (strictLicenses && result.unverified.length > 0) {
      problems.push({ code: "license_not_verified", name: result.unverified.join(", "), detail: "not installed, so the license could not be compared (run pnpm install)" });
    }
  }
  return { problems, licenses, found };
}

// ------------------------------------------------------------------ command line

function readOptional(path) { try { return path ? readFileSync(path, "utf8") : ""; } catch { return ""; } }

function main(argv) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const out = (s) => process.stdout.write(`${s}\n`);
  const err = (s) => process.stderr.write(`${s}\n`);
  const [command, ...rest] = argv;
  const opt = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };

  if (command === "check") {
    const { problems, licenses, found } = checkRepository(root, { strictLicenses: rest.includes("--strict-licenses") });
    if (problems.length > 0) {
      err(`Dependency review FAILED (${problems.length}):`);
      for (const p of problems) err(`  [${p.code}] ${p.name}: ${p.detail}`);
      err(`Fix: edit ${MANIFEST_PATH} (license and reason are required), then run: node scripts/deps-review.mjs write-doc --date <today>`);
      process.exitCode = 1;
      return;
    }
    out(`Dependency review OK: ${found.length} direct dependencies, all reviewed; licenses verified from installed packages: ${licenses.verified}${licenses.unverified.length ? `, not installed (unverified): ${licenses.unverified.join(", ")}` : ""}.`);
    return;
  }
  if (command === "write-doc") {
    const date = opt("--date");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) { err("write-doc needs --date YYYY-MM-DD"); process.exitCode = 2; return; }
    const manifest = readJson(join(root, MANIFEST_PATH));
    const found = scanRepository(root);
    const lock = parseLockImporters(readFileSync(join(root, "pnpm-lock.yaml"), "utf8"));
    const audit = { all: parseAudit(readOptional(opt("--audit-all"))), prod: parseAudit(readOptional(opt("--audit-prod"))) };
    writeFileSync(join(root, DOC_PATH), renderDoc({ manifest, found, lock, audit, date }));
    out(`Wrote ${DOC_PATH}. audit all: ${audit.all.status === "ok" ? "ran" : `NOT RUN (${audit.all.reason})`}; audit prod: ${audit.prod.status === "ok" ? "ran" : `NOT RUN (${audit.prod.reason})`}.`);
    return;
  }
  err("usage: deps-review.mjs check [--strict-licenses] | write-doc --date YYYY-MM-DD [--audit-all FILE] [--audit-prod FILE]");
  process.exitCode = 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
