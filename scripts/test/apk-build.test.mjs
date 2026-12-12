// Tests for the APK build (task 3.6): scripts/verify-apk.mjs and .github/workflows/android-apk.yml.
// Run: node --test scripts/test/apk-build.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compareBadging, expectedFromAppJson, inspectEntries, parseBadging } from "../verify-apk.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, "utf8");

const goodApk = () => [
  "AndroidManifest.xml", "classes.dex", "resources.arsc", "assets/index.android.bundle",
  "lib/arm64-v8a/libargon2jni.so", "lib/arm64-v8a/libexpo-sqlite.so", "lib/armeabi-v7a/libargon2jni.so", "lib/armeabi-v7a/libexpo-sqlite.so",
  "META-INF/CERT.RSA",
];

// ---------------------------------------------------------------- verify-apk.mjs

test("inspectEntries accepts an APK with the bundle and both ABIs", () => {
  const r = inspectEntries(goodApk());
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.abis, ["arm64-v8a", "armeabi-v7a"]);
});

test("inspectEntries reports every missing required entry", () => {
  for (const name of ["AndroidManifest.xml", "classes.dex", "resources.arsc", "assets/index.android.bundle"]) {
    const r = inspectEntries(goodApk().filter((e) => e !== name));
    assert.deepEqual(r.problems, [`missing entry: ${name}`]);
  }
});

test("inspectEntries fails when a target ABI has no native library, and only notes an extra ABI", () => {
  const noArm32 = inspectEntries(goodApk().filter((e) => !e.startsWith("lib/armeabi-v7a/")));
  assert.deepEqual(noArm32.problems, ["no native libraries for armeabi-v7a"]);
  const extra = inspectEntries([...goodApk(), "lib/x86/libfoo.so"]);
  assert.deepEqual(extra.problems, []);
  assert.ok(extra.notes.some((n) => n.includes("unexpected ABI") && n.includes("x86")));
});

test("inspectEntries says plainly when the argon2 or sqlite library is not found by name (a note, never a claim of proof)", () => {
  const r = inspectEntries(["AndroidManifest.xml", "classes.dex", "resources.arsc", "assets/index.android.bundle", "lib/arm64-v8a/libother.so", "lib/armeabi-v7a/libother.so"]);
  assert.deepEqual(r.problems, []);
  assert.ok(r.notes.some((n) => n.includes("argon2: NOT found by name")));
  assert.ok(r.notes.some((n) => n.includes("sqlite/sqlcipher: NOT found by name")));
});

test("parseBadging reads package, versions and SDK levels", () => {
  const text = "package: name='com.sispharma.app' versionCode='1' versionName='0.0.1' platformBuildVersionCode='36'\nsdkVersion:'24'\ntargetSdkVersion:'36'\n";
  assert.deepEqual(parseBadging(text), { packageName: "com.sispharma.app", versionCode: "1", versionName: "0.0.1", minSdk: 24, targetSdk: 36 });
  assert.equal(parseBadging("nothing useful").packageName, null);
});

test("compareBadging matches app.json and flags a different package or version", () => {
  const expected = expectedFromAppJson(JSON.parse(read("apps/mobile/app.json")));
  assert.equal(expected.packageName, "com.sispharma.app");
  assert.deepEqual(compareBadging({ packageName: expected.packageName, versionName: expected.versionName }, expected), []);
  assert.equal(compareBadging({ packageName: "com.other", versionName: expected.versionName }, expected).length, 1);
  assert.equal(compareBadging({ packageName: expected.packageName, versionName: "9.9.9" }, expected).length, 1);
  assert.equal(compareBadging({ packageName: null, versionName: null }, expected).length, 1);
});

// ---------------------------------------------------------------- the workflow (text checks: no YAML parser is a dependency)

const wf = read(".github/workflows/android-apk.yml");
const ci = read(".github/workflows/ci.yml");
const usesOf = (text) => [...text.matchAll(/^\s*-?\s*uses:\s*([^\s@]+)@(\S+)/gm)].map((m) => ({ action: m[1], ref: m[2] }));

test("the APK workflow is manual only, read-only and uses no secret", () => {
  const on = /^on:\n((?:[ \t]+.*\n)+)/m.exec(wf)?.[1] ?? "";
  assert.deepEqual(on.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")), ["workflow_dispatch:"]);
  assert.match(wf, /^permissions:\n\s+contents: read\n/m);
  assert.doesNotMatch(wf, /secrets\./);
  assert.doesNotMatch(wf, /pull_request_target/);
  assert.match(wf, /timeout-minutes: \d+/);
});

test("every action is pinned by major version and matches the version ci.yml already uses", () => {
  const ciVersions = new Map(usesOf(ci).map((u) => [u.action, u.ref]));
  const used = usesOf(wf);
  assert.ok(used.length >= 5);
  for (const u of used) {
    assert.match(u.ref, /^v\d+$/, `${u.action} must be pinned by major version`);
    if (ciVersions.has(u.action)) assert.equal(u.ref, ciVersions.get(u.action), `${u.action} differs from ci.yml`);
  }
});

test("the workflow checks first, then builds, then inspects, then uploads", () => {
  const order = ["pnpm typecheck", "pnpm test", "expo prebuild --platform android", "assembleRelease", "scripts/verify-apk.mjs", "upload-artifact"];
  let at = -1;
  for (const marker of order) {
    const i = wf.indexOf(marker);
    assert.ok(i > at, `${marker} must appear, after the previous step`);
    at = i;
  }
  assert.match(wf, /if-no-files-found: error/);
  assert.match(wf, /-PreactNativeArchitectures=arm64-v8a,armeabi-v7a/);
});

test("generated Android files, keystores and databases stay out of git", () => {
  const ignore = read(".gitignore");
  for (const line of ["apps/mobile/android/", "*.keystore", "*.jks", ".env"]) assert.ok(ignore.split("\n").includes(line), `.gitignore must contain ${line}`);
});
