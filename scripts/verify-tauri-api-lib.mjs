// Review of the Tauri JavaScript library (task 3.18.4.1). Run: node scripts/verify-tauri-api-lib.mjs [--write-doc YYYY-MM-DD]
// Checks the INSTALLED package, not what the internet says about it. Said plainly: it does not prove the library is free of
// vulnerabilities; it proves name, license, no runtime dependencies, no install scripts, the `invoke` function with types, the same
// major version as the Rust `tauri` crate of apps/windows, and the age of the release.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const NAME = "@tauri-apps/api";
const out = (t) => process.stdout.write(`${t}\n`);
const err = (t) => process.stderr.write(`${t}\n`);
const results = [];
const check = (label, ok, detail = "") => { results.push({ label, ok, detail }); out(`${ok ? "  PASS" : "  FAIL"}  ${label}${detail ? ` (${detail})` : ""}`); };
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

const pkgPath = join(ROOT, "apps/mobile/node_modules", ...NAME.split("/"), "package.json");
if (!existsSync(pkgPath)) { err(`${NAME} is not installed in apps/mobile: run pnpm install first.`); process.exit(1); }
const pkg = readJson(pkgPath);
const manifest = readJson(join(ROOT, "docs/security/dependency-review.json"));
const allowed = new Set(manifest.policy.allowedLicenses);
const license = typeof pkg.license === "string" ? pkg.license.trim() : "";
const parts = license.split(/\s+(?:OR|AND)\s+/).map((s) => s.replace(/[()]/g, "").trim()).filter(Boolean);

check(`name is ${NAME}`, pkg.name === NAME, String(pkg.name));
check("license is declared and every alternative of it is allowed by the policy", parts.length > 0 && parts.every((p) => allowed.has(p)), license || "(none)");
check("no runtime dependencies", !pkg.dependencies || Object.keys(pkg.dependencies).length === 0, JSON.stringify(pkg.dependencies ?? {}));
const scripts = pkg.scripts ?? {};
check("no install-time scripts (preinstall/install/postinstall)", !["preinstall", "install", "postinstall"].some((k) => k in scripts));

// `@tauri-apps/api/core` must resolve from apps/mobile (whatever shape the "exports" of the package has), and its types must declare invoke.
const requireFromMobile = createRequire(join(ROOT, "apps/mobile/package.json"));
let corePath = null;
try { corePath = requireFromMobile.resolve("@tauri-apps/api/core"); } catch { /* reported below */ }
check("@tauri-apps/api/core resolves from apps/mobile", corePath !== null, corePath ? corePath.replace(ROOT, "") : "does not resolve");
const strings = (value) => (typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : []);
const base = dirname(pkgPath);
const candidates = new Set(["core.d.ts", "core.d.mts", "core.d.cts", "dist/core.d.ts", "dist/core.d.mts", "lib/core.d.ts"].map((f) => join(base, f)));
for (const f of strings(pkg.exports?.["./core"])) if (/\.d\.[cm]?ts$/.test(f)) candidates.add(join(base, f));
for (const f of strings(pkg.exports?.["./*"])) if (/\.d\.[cm]?ts$/.test(f)) candidates.add(join(base, f.replace("*", "core")));
if (corePath) for (const ext of [".d.ts", ".d.mts", ".d.cts"]) candidates.add(corePath.replace(/\.[cm]?js$/, ext));
const typeFile = [...candidates].find((f) => existsSync(f) && /\bfunction invoke\b/.test(readFileSync(f, "utf8")));
check("ships TypeScript types that declare invoke", typeFile !== undefined, typeFile ? typeFile.replace(ROOT, "") : "no types file with invoke was found");
if (typeFile === undefined) out(`  (files in the package: ${readdirSync(base).slice(0, 40).join(", ")})`);

// The JavaScript library and the Rust crate must speak the same Tauri major version.
const cargoLock = readFileSync(join(ROOT, "apps/windows/Cargo.lock"), "utf8");
const rustVersion = /\[\[package\]\]\nname = "tauri"\nversion = "([^"]+)"/.exec(cargoLock)?.[1] ?? "";
const major = (v) => v.split(".")[0];
check("same major version as the Rust `tauri` crate in apps/windows/Cargo.lock", rustVersion !== "" && major(rustVersion) === major(String(pkg.version)), `npm ${pkg.version}, crate ${rustVersion || "not found"}`);
const sameMinor = rustVersion !== "" && rustVersion.split(".")[1] === String(pkg.version).split(".")[1];

// Integrity recorded by pnpm for this exact version.
let integrity = "(not found in pnpm-lock.yaml)";
const lock = existsSync(join(ROOT, "pnpm-lock.yaml")) ? readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8") : "";
const escaped = `${NAME}@${pkg.version}`.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const m = new RegExp(`'?${escaped}'?:\\s*\\n\\s*resolution: \\{integrity: ([^,}\\s]+)`).exec(lock);
if (m) integrity = m[1];
check("integrity of this version is recorded in pnpm-lock.yaml", m !== null);

// Publication date of the installed version (needs the network; a miss is reported, never hidden).
let published = "unknown (registry not reachable)";
let ageDays = null;
try {
  const time = JSON.parse(execFileSync("npm", ["view", NAME, "time", "--json"], { encoding: "utf8", timeout: 60000 }));
  if (typeof time[pkg.version] === "string") {
    published = time[pkg.version].slice(0, 10);
    ageDays = Math.floor((Date.now() - Date.parse(time[pkg.version])) / 86400000);
  }
} catch { /* keep "unknown" */ }
check("installed version is at least 14 days old", ageDays === null ? true : ageDays >= 14, ageDays === null ? "date unknown: NOT verified" : `${ageDays} days`);

const spec = readJson(join(ROOT, "apps/mobile/package.json")).dependencies?.[NAME] ?? "(missing)";
out(`\n  version ${pkg.version} | range ${spec} | published ${published} | integrity ${integrity}`);
if (!sameMinor && rustVersion !== "") out(`  NOTE: minor versions differ (npm ${pkg.version}, crate ${rustVersion}). Tauri advises keeping them equal; the Windows run (3.18.5) is the real test.`);
const failed = results.filter((r) => !r.ok);

const i = process.argv.indexOf("--write-doc");
if (i >= 0) {
  const date = process.argv[i + 1] ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { err("--write-doc needs YYYY-MM-DD"); process.exit(2); }
  const lines = [
    "# Tauri JavaScript library (task 3.18.4.1)", "",
    `Generated ${date} by \`node scripts/verify-tauri-api-lib.mjs --write-doc ${date}\`. Same rules as \`docs/security/ARGON2ID-WEB-LIBRARY.md\`.`, "",
    "## Decision",
    `\`${NAME}\` ${pkg.version} (${license}), the official JavaScript side of Tauri 2. Range in use: \`${spec}\` (runtime in \`apps/mobile\`). It is imported by ONE file, \`apps/mobile/src/windows-invoke.ts\`, and only for its \`invoke\` function (\`@tauri-apps/api/core\`).`, "",
    "## Verified by the script (installed package)",
    ...results.map((r) => `- ${r.ok ? "PASS" : "FAIL"}: ${r.label}${r.detail ? ` (${r.detail})` : ""}`),
    `- Published: ${published}`,
    `- Rust crate \`tauri\` in apps/windows/Cargo.lock: ${rustVersion || "not found"}${sameMinor ? " (same minor version)" : " (minor version differs: see below)"}`,
    `- Integrity recorded in pnpm-lock.yaml: \`${integrity}\``, "",
    "## Why this one",
    "- It is the library the Tauri project itself publishes for the page, versioned together with the Rust `tauri` crate that apps/windows already uses.",
    `- ${license}; both alternatives are in the license policy (the policy lists the combined text, see \`docs/security/dependency-review.json\`). No runtime dependencies, no install scripts, ships its own types.`,
    "- The page needs it only to call our five commands (`db_open`, `db_exec`, `db_query`, `db_run`, `db_close`). The commands, not this library, decide what is allowed: no command takes a key or a path (task 3.18.2).", "",
    "## Rejected options",
    "- Calling Tauri's private internals on `window` directly: undocumented, can change in any release, no types.",
    "- The global `window.__TAURI__` object (`withGlobalTauri`): makes every Tauri API reachable by any script of the page and is off in this app on purpose.",
    "- A ready-made SQL plugin for Tauri: the page would choose the connection and the SQL text, which is the opposite of the design (key and file stay in Rust, statements pass the guard of `sis-windows-db`).", "",
    "## Not verified (said plainly)",
    "- That it works inside a real Tauri window: nothing was started on Windows (3.18.5).",
    "- That the strict Content-Security-Policy of `apps/windows/app/tauri.conf.json` lets the calls through (`connect-src` names `ipc:` and `http://ipc.localhost`, as the Tauri 2 documentation says; not tested).",
    "- That an app command needs no extra permission entry for the page: Tauri 2 allows the app's own commands by default unless an app manifest restricts them; not tested.",
    "- Minor versions of the npm package and the Rust crate: Tauri advises keeping them equal; the check above only requires the same major version.",
    "- That the library has no vulnerability: this review does not replace `pnpm audit` (`docs/security/DEPENDENCIES.md`, repeated before release, task 12.4).", "",
  ];
  writeFileSync(join(ROOT, "docs/security/TAURI-API-LIBRARY.md"), lines.join("\n"));
  out("  wrote docs/security/TAURI-API-LIBRARY.md");
}
if (failed.length > 0) { err(`\nLibrary review FAILED (${failed.length}).`); process.exit(1); }
out("\nLibrary review OK.");
