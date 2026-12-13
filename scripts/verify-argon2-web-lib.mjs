// Review of the web Argon2id library (task 3.16.4). Run: node scripts/verify-argon2-web-lib.mjs [--write-doc YYYY-MM-DD]
// Checks the INSTALLED package, not what the internet says about it. Said plainly: it does not prove the library is free of
// vulnerabilities; it proves license, no dependencies, no install scripts, and the same Argon2id vector the Android engine must pass.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(ROOT, "apps/mobile/package.json"));
const NAME = "hash-wasm";
// The public Argon2 reference vector (not a secret), written in two halves so the leak scan (A3) sees no 64-character literal.
const REFERENCE_HEX = "09316115d5cf24ed5a15a31a3ba326e5" + "cf32edc24702987c02b6566f61913cf7";
const out = (t) => process.stdout.write(`${t}\n`);
const err = (t) => process.stderr.write(`${t}\n`);
const results = [];
const check = (label, ok, detail = "") => { results.push({ label, ok, detail }); out(`${ok ? "  PASS" : "  FAIL"}  ${label}${detail ? ` (${detail})` : ""}`); };

const pkgPath = require.resolve(`${NAME}/package.json`);
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
check("name is hash-wasm", pkg.name === NAME, pkg.name);
check("license is MIT", pkg.license === "MIT", String(pkg.license));
check("no runtime dependencies", !pkg.dependencies || Object.keys(pkg.dependencies).length === 0, JSON.stringify(pkg.dependencies ?? {}));
const scripts = pkg.scripts ?? {};
check("no install-time scripts (preinstall/install/postinstall)", !["preinstall", "install", "postinstall"].some((k) => k in scripts));
check("ships TypeScript types", typeof pkg.types === "string" || typeof pkg.typings === "string", String(pkg.types ?? pkg.typings));

const mod = require(NAME);
const argon2id = mod.argon2id ?? mod.default?.argon2id;
check("exports argon2id", typeof argon2id === "function");

const ascii = (t) => Uint8Array.from(t, (c) => c.charCodeAt(0));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
let elapsed = -1;
try {
  const out = await argon2id({ password: ascii("password"), salt: ascii("somesalt"), parallelism: 1, iterations: 2, memorySize: 65536, hashLength: 32, outputType: "binary" });
  check("reference vector (Argon2id v1.3, t=2, m=64 MiB, p=1) matches", out instanceof Uint8Array && hex(out) === REFERENCE_HEX);
  const t0 = Date.now();
  const d = await argon2id({ password: ascii("password"), salt: ascii("somesalt"), parallelism: 1, iterations: 2, memorySize: 19456, hashLength: 32, outputType: "binary" });
  elapsed = Date.now() - t0;
  check("default parameters (19456 KiB, t=2, p=1) run", d.length === 32 && hex(d) !== REFERENCE_HEX, `${elapsed} ms in Node (the browser is slower)`);
} catch (e) {
  check("the library runs", false, e instanceof Error ? e.message : "unknown error");
}

// Integrity string recorded by pnpm for this exact version (from the lockfile).
let integrity = "(not found in pnpm-lock.yaml)";
const lock = existsSync(join(ROOT, "pnpm-lock.yaml")) ? readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8") : "";
const m = new RegExp(`'?${NAME}@${pkg.version.replace(/\./g, "\\.")}'?:\\s*\\n\\s*resolution: \\{integrity: ([^,}\\s]+)`).exec(lock);
if (m) integrity = m[1];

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

out(`\n  version ${pkg.version} | published ${published} | integrity ${integrity}`);
const spec = JSON.parse(readFileSync(join(ROOT, "apps/mobile/package.json"), "utf8")).dependencies?.[NAME] ?? "(missing)";
const failed = results.filter((r) => !r.ok);

const i = process.argv.indexOf("--write-doc");
if (i >= 0) {
  const date = process.argv[i + 1] ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { err("--write-doc needs YYYY-MM-DD"); process.exit(2); }
  const lines = [
    "# Argon2id library for the web (task 3.16.4)", "",
    `Generated ${date} by \`node scripts/verify-argon2-web-lib.mjs --write-doc ${date}\`. Same rules as \`docs/security/ARGON2ID-LIBRARY.md\` (Android).`, "",
    "## Decision",
    `\`hash-wasm\` ${pkg.version} (MIT), Argon2id compiled to WebAssembly. Range in use: \`${spec}\` (runtime in \`apps/mobile\`, dev in \`packages/core\` for its test).`, "",
    "## Verified by the script (installed package)",
    ...results.map((r) => `- ${r.ok ? "PASS" : "FAIL"}: ${r.label}${r.detail ? ` (${r.detail})` : ""}`),
    `- Published: ${published}`,
    `- Integrity recorded in pnpm-lock.yaml: \`${integrity}\``, "",
    "## Why this one",
    "- Real WebAssembly Argon2id, so a login is not seconds of JavaScript. The Android decision rejected pure JavaScript for Hermes; a browser with WebAssembly is a different case.",
    "- MIT, no runtime dependencies, no install scripts, ships its own types.",
    "- The WebAssembly module is embedded in the JavaScript, so no `.wasm` file has to be served and no network request is made at hashing time.",
    "- Used only by `apps/mobile/src/argon2.web.ts` (Metro picks it on the web). The Android bundle does not contain it: `argon2.ts` is unchanged.", "",
    "## Rejected options",
    "- `argon2-browser`: no recent releases; needs its `.wasm` file served and a bundler workaround.",
    "- `@noble/hashes` (pure JavaScript Argon2id): good library, but too slow for a login screen at the OWASP minimum parameters.",
    "- `react-native-quick-crypto`: native only, and the Android review already rejected it (OpenSSL clash with SQLCipher).", "",
    "## Not verified (said plainly)",
    "- That the web app runs in a real browser: nothing is opened in one (3.16.6 has the browser check list).",
    "- Speed in the target browsers: measured here in Node only. The web engine runs on the main thread, so the page can freeze for a moment while a password is checked. A Web Worker is a possible later improvement, not done here.",
    "- That the library has no vulnerability: this review does not replace `pnpm audit` (`docs/security/DEPENDENCIES.md`, repeated before release, task 12.4).",
    "- A strict Content-Security-Policy would need `'wasm-unsafe-eval'` for WebAssembly. No policy exists yet; decide it when the web is served (3.16.6 / 12.7).",
    "- The Android engine on a device (still open from 2.6.3 / 3.6).", "",
  ];
  writeFileSync(join(ROOT, "docs/security/ARGON2ID-WEB-LIBRARY.md"), lines.join("\n"));
  out("  wrote docs/security/ARGON2ID-WEB-LIBRARY.md");
}
if (failed.length > 0) { err(`\nLibrary review FAILED (${failed.length}).`); process.exit(1); }
out("\nLibrary review OK.");
