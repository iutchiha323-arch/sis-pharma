// Tests for the web build setup (task 3.16.2): the dependencies, their review, app.json, metro.config.js and the export script.
// Run: node --test scripts/test/web-build.test.mjs
// What these do NOT prove: that `expo export --platform web` works (the task script runs it) or that the web app works (3.16.3 to 3.16.6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isPlainRange } from "../deps-review.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, "utf8");
const json = (p) => JSON.parse(read(p));
const WEB_DEPS = ["react-native-web", "react-dom", "@expo/metro-runtime"];

const mobile = json("apps/mobile/package.json");
const review = json("docs/security/dependency-review.json");

test("the web packages are direct dependencies of the mobile app, each with a plain version range", () => {
  for (const name of WEB_DEPS) {
    const spec = mobile.dependencies?.[name];
    assert.equal(typeof spec, "string", `${name} is missing from apps/mobile/package.json`);
    assert.ok(isPlainRange(spec), `${name}: ${spec} is not a plain range`);
  }
});

test("react-dom is exactly the version of react (a different pair breaks at start-up)", () => {
  assert.equal(mobile.dependencies["react-dom"], mobile.dependencies.react);
});

test("each web package is reviewed: same range, runtime scope, an allowed license and a reason", () => {
  const allowed = new Set(review.policy.allowedLicenses);
  for (const name of WEB_DEPS) {
    const entry = review.dependencies.find((e) => e.ecosystem === "npm" && e.name === name);
    assert.ok(entry, `${name} is not in docs/security/dependency-review.json`);
    assert.ok(entry.specs.includes(mobile.dependencies[name]), `${name}: the reviewed ranges do not include ${mobile.dependencies[name]}`);
    assert.equal(entry.scope, "runtime");
    assert.ok(allowed.has(entry.license), `${name}: license ${entry.license} is not allowed`);
    assert.ok(entry.reason.trim().length >= 10 && entry.reason.includes("3.16.2"), name);
  }
});

test("the generated dependency document lists the web packages", () => {
  const doc = read("docs/security/DEPENDENCIES.md");
  for (const name of WEB_DEPS) assert.ok(doc.includes(`\`${name}\``), name);
});

test("app.json asks for the Metro web bundler and a single page, and keeps the Android settings", () => {
  const app = json("apps/mobile/app.json").expo;
  assert.deepEqual(app.web, { bundler: "metro", output: "single" });
  assert.equal(app.android.package, "com.sispharma.app");
  assert.equal(app.android.allowBackup, false);
  assert.ok(JSON.stringify(app.plugins).includes("useSQLCipher"));
});

test("metro.config.js is Expo's default plus the wasm asset type and the two isolation headers (3.16.5), and nothing else", () => {
  const code = read("apps/mobile/metro.config.js").replace(/\/\/.*$/gm, "");
  assert.match(code, /require\("expo\/metro-config"\)/);
  assert.match(code, /getDefaultConfig\(__dirname\)/);
  assert.match(code, /assetExts\.push\("wasm"\)/);
  assert.match(code, /enhanceMiddleware/);
  assert.match(code, /"Cross-Origin-Opener-Policy", "same-origin"/);
  assert.match(code, /"Cross-Origin-Embedder-Policy", "require-corp"/);
  assert.match(code, /module\.exports = config;/);
  assert.doesNotMatch(code, /sourceExts|blockList|transformer|extraNodeModules|alias/);
});

test("the export script is `expo export` for the web only", () => {
  assert.equal(mobile.scripts["web:export"], "expo export --platform web");
  assert.equal(mobile.scripts.start, "expo start");
});

test("the architecture notes say what 3.16.2 does and does not prove", () => {
  const arch = read("docs/ARCHITECTURE.md");
  assert.match(arch, /^- 3\.16\.2 done:/m);
  assert.match(arch, /bundle that builds is NOT a working web app/);
});
