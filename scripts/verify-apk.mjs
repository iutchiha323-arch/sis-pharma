// APK inspection (task 3.6).  node scripts/verify-apk.mjs <file.apk>
// Run by .github/workflows/android-apk.yml right after the build. It proves STRUCTURE only: the APK is signed, has the right
// package and version, a JavaScript bundle, and native libraries for both target ABIs. It does NOT prove the app works:
// that is checked on a real device (3.7). Nothing printed here is a secret (package, version, certificate subject, file names).
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REQUIRED_ABIS = ["arm64-v8a", "armeabi-v7a"];
export const REQUIRED_ENTRIES = ["AndroidManifest.xml", "classes.dex", "resources.arsc", "assets/index.android.bundle"];

/** entries: file names inside the APK. Returns { problems, notes, abis }. */
export function inspectEntries(entries) {
  const problems = [];
  const notes = [];
  const set = new Set(entries);
  for (const name of REQUIRED_ENTRIES) if (!set.has(name)) problems.push(`missing entry: ${name}`);

  const libs = new Map(); // abi -> [file names]
  for (const e of entries) {
    const m = /^lib\/([^/]+)\/([^/]+\.so)$/.exec(e);
    if (m) libs.set(m[1], [...(libs.get(m[1]) ?? []), m[2]]);
  }
  for (const abi of REQUIRED_ABIS) if ((libs.get(abi) ?? []).length === 0) problems.push(`no native libraries for ${abi}`);
  for (const abi of libs.keys()) if (!REQUIRED_ABIS.includes(abi)) notes.push(`unexpected ABI in the APK: ${abi}`);

  // Evidence only, by file name: the real proof is the on-device checks (3.7).
  for (const abi of REQUIRED_ABIS) {
    const files = libs.get(abi) ?? [];
    notes.push(`${abi}: ${files.length} libraries; argon2: ${files.some((f) => /argon2/i.test(f)) ? "found" : "NOT found by name"}; sqlite/sqlcipher: ${files.some((f) => /sql/i.test(f)) ? "found" : "NOT found by name"}`);
  }
  return { problems, notes, abis: [...libs.keys()].sort() };
}

/** Reads the useful lines of `aapt2 dump badging`. */
export function parseBadging(text) {
  const pkg = /^package: .*?name='([^']*)'.*?versionCode='([^']*)'.*?versionName='([^']*)'/m.exec(text);
  const sdk = /^sdkVersion:'(\d+)'/m.exec(text);
  const target = /^targetSdkVersion:'(\d+)'/m.exec(text);
  return {
    packageName: pkg?.[1] ?? null,
    versionCode: pkg?.[2] ?? null,
    versionName: pkg?.[3] ?? null,
    minSdk: sdk ? Number(sdk[1]) : null,
    targetSdk: target ? Number(target[1]) : null,
  };
}

/** What app.json promises; the APK must say the same. */
export function expectedFromAppJson(json) {
  return { packageName: json?.expo?.android?.package ?? null, versionName: json?.expo?.version ?? null };
}

export function compareBadging(badging, expected) {
  const problems = [];
  if (badging.packageName === null) problems.push("could not read the package name from the APK");
  else if (badging.packageName !== expected.packageName) problems.push(`package is ${badging.packageName}, app.json says ${expected.packageName}`);
  if (badging.versionName !== null && badging.versionName !== expected.versionName) problems.push(`versionName is ${badging.versionName}, app.json says ${expected.versionName}`);
  return problems;
}

function buildToolsDir() {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  if (!sdk || !existsSync(join(sdk, "build-tools"))) return null;
  const versions = readdirSync(join(sdk, "build-tools")).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of versions) {
    const dir = join(sdk, "build-tools", v);
    if (existsSync(join(dir, "aapt2")) && existsSync(join(dir, "apksigner"))) return dir;
  }
  return null;
}

function main() {
  const apk = process.argv[2];
  if (!apk || !existsSync(apk)) { process.stderr.write("usage: node scripts/verify-apk.mjs <file.apk>\n"); process.exit(2); }
  const root = fileURLToPath(new URL("../", import.meta.url));
  const problems = [];
  const lines = [];

  const entries = execFileSync("unzip", ["-Z1", apk], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter(Boolean);
  const inspected = inspectEntries(entries);
  problems.push(...inspected.problems);
  lines.push(`Size: ${(statSync(apk).size / 1048576).toFixed(1)} MB`, `ABIs: ${inspected.abis.join(", ") || "none"}`, ...inspected.notes);

  const tools = buildToolsDir();
  if (tools === null) {
    problems.push("Android build-tools (aapt2, apksigner) not found: the APK could not be inspected");
  } else {
    const badging = parseBadging(execFileSync(join(tools, "aapt2"), ["dump", "badging", apk], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
    const expected = expectedFromAppJson(JSON.parse(readFileSync(join(root, "apps/mobile/app.json"), "utf8")));
    problems.push(...compareBadging(badging, expected));
    lines.push(`Package: ${badging.packageName} (versionName ${badging.versionName}, versionCode ${badging.versionCode})`, `minSdk ${badging.minSdk}, targetSdk ${badging.targetSdk}`);
    try {
      const out = execFileSync(join(tools, "apksigner"), ["verify", "--print-certs", apk], { encoding: "utf8" });
      const subject = /Signer #1 certificate DN: (.*)/.exec(out)?.[1] ?? "unknown";
      lines.push(`Signature: valid. Signer: ${subject} (testing key; the release key is task 12.5)`);
    } catch {
      problems.push("apksigner verify failed: the APK is not correctly signed");
    }
  }

  const report = [`## APK check: ${problems.length === 0 ? "passed" : "FAILED"}`, "", ...lines.map((l) => `- ${l}`), ...problems.map((p) => `- PROBLEM: ${p}`), "",
    "Structure only. Whether the app runs, and whether the database really is encrypted, is checked on a device (task 3.7)."].join("\n");
  process.stdout.write(`${report}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
  process.exit(problems.length === 0 ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
