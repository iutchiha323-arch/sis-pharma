// Tests for scripts/deps-review.mjs (task 2.9.2.2). Run: node --test scripts/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  checkRepository, collectDirect, collectGradle, isPlainRange, licenseOf, parseAudit, parseLockImporters, renderDoc, reviewDependencies,
  verifyInstalledLicenses,
} from "../deps-review.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

const manifest = () => ({
  policy: { allowedLicenses: ["MIT", "Apache-2.0"] },
  dependencies: [
    { ecosystem: "npm", name: "typescript", specs: ["^5.6.3", "~6.0.3"], scope: "dev", license: "Apache-2.0", reason: "Type checker for every workspace." },
    { ecosystem: "npm", name: "react", specs: ["19.3.0"], scope: "runtime", license: "MIT", reason: "UI library for the mobile app." },
    { ecosystem: "gradle", name: "com.example:lib", specs: ["1.6.0"], scope: "native", license: "MIT", reason: "A native library we use." },
  ],
});
const pkg = (dir, json) => ({ dir, json });
const codes = (problems) => problems.map((p) => p.code);

// ---------------------------------------------------------------- collecting

test("collectDirect reads all four sections and skips links between our own workspace packages", () => {
  const found = collectDirect([
    pkg(".", { name: "root", devDependencies: { typescript: "^5.6.3" } }),
    pkg("apps/m", { name: "@sis/m", dependencies: { "@sis/core": "workspace:*", react: "19.3.0" }, optionalDependencies: { o: "1.0.0" }, peerDependencies: { p: "^1" } }),
    pkg("packages/core", { name: "@sis/core" }),
  ]);
  assert.deepEqual(found.map((f) => `${f.dir}:${f.section}:${f.name}`).sort(), [
    ".:devDependencies:typescript", "apps/m:dependencies:react", "apps/m:optionalDependencies:o", "apps/m:peerDependencies:p",
  ]);
});

test("a workspace: spec for a package that is NOT ours is still collected (and then refused)", () => {
  const found = collectDirect([pkg(".", { name: "root", dependencies: { stranger: "workspace:*" } })]);
  assert.equal(found.length, 1);
  assert.ok(codes(reviewDependencies(found, manifest())).includes("non_registry_spec"));
});

test("collectDirect marks a block or a spec that is not the right type as malformed", () => {
  const a = collectDirect([pkg(".", { name: "r", dependencies: ["x"] })]);
  const b = collectDirect([pkg(".", { name: "r", dependencies: { x: 5 } })]);
  assert.equal(a[0].malformed, true);
  assert.equal(b[0].malformed, true);
  assert.deepEqual(codes(reviewDependencies([...a, ...b], manifest())).filter((c) => c === "unreadable_dependency").length, 2);
});

test("collectGradle reads quotes, parentheses, platform() and ignores comments and project()", () => {
  const text = [
    "plugins { id 'com.android.library'; id 'org.example.plug' version '2.0.1' }",
    "dependencies {",
    '  // implementation "ghost:ghost:9.9.9"',
    '  /* api "ghost2:ghost2:1.0" */',
    '  implementation "com.example:lib:1.6.0"',
    "  api('g.one:art-one:2.0')",
    "  implementation platform('g.bom:bom:3.1')",
    '  implementation "no.version:lib"',
    "  implementation project(':other')",
    '  testImplementation "junit:junit:4.13.2" // trailing comment',
    "}",
  ].join("\n");
  const found = collectGradle(text, "d");
  assert.deepEqual(found.map((f) => `${f.name}@${f.spec}`), [
    "com.example:lib@1.6.0", "g.one:art-one@2.0", "g.bom:bom@3.1", "no.version:lib@", "junit:junit@4.13.2", "plugin:org.example.plug@2.0.1",
  ]);
});

test("collectGradle never skips a dependency line it cannot read (version catalogs, files(), variables)", () => {
  const found = collectGradle(["implementation libs.some.lib", "implementation files('x.jar')", 'implementation "g:a:$ver"'].join("\n"), "d");
  assert.equal(found.filter((f) => f.unparsed).length, 2);
  assert.equal(found.filter((f) => !f.unparsed).length, 1);
});

// ---------------------------------------------------------------- the review

test("a reviewed repository passes", () => {
  const found = [
    ...collectDirect([pkg(".", { name: "r", devDependencies: { typescript: "^5.6.3" } }), pkg("apps/m", { name: "m", dependencies: { react: "19.3.0" }, devDependencies: { typescript: "~6.0.3" } })]),
    ...collectGradle('implementation "com.example:lib:1.6.0"', "apps/m/x"),
  ];
  assert.deepEqual(reviewDependencies(found, manifest()), []);
});

test("a new dependency without review is refused and named", () => {
  const found = collectDirect([pkg("apps/m", { name: "m", dependencies: { react: "19.3.0", "left-pad": "^1.3.0" } })]);
  const problems = reviewDependencies(found, manifest());
  assert.ok(problems.some((p) => p.code === "unreviewed_dependency" && p.name === "left-pad"));
});

test("a new Gradle dependency without review is refused", () => {
  const found = collectGradle('implementation "evil.group:evil:1.0.0"', "d");
  assert.ok(reviewDependencies(found, manifest()).some((p) => p.code === "unreviewed_dependency" && p.name === "evil.group:evil"));
});

test("a changed range of a reviewed dependency is refused until the manifest is edited", () => {
  const found = collectDirect([pkg("apps/m", { name: "m", dependencies: { react: "^19.3.0" } })]);
  const problems = reviewDependencies(found, manifest());
  assert.ok(problems.some((p) => p.code === "unreviewed_spec" && p.name === "react"));
});

test("an npm entry does not stand in for a Gradle dependency of the same name", () => {
  const m = manifest();
  m.dependencies = m.dependencies.filter((e) => e.ecosystem !== "gradle");
  m.dependencies.push({ ecosystem: "npm", name: "com.example:lib", specs: ["1.6.0"], scope: "dev", license: "MIT", reason: "Some other thing entirely." });
  const found = collectGradle('implementation "com.example:lib:1.6.0"', "d");
  assert.ok(reviewDependencies(found, m).some((p) => p.code === "unreviewed_dependency" && p.name === "com.example:lib"));
});

test("an entry that nothing uses any more is reported", () => {
  const found = collectDirect([pkg(".", { name: "r", dependencies: { react: "19.3.0" } })]);
  const problems = reviewDependencies(found, manifest());
  assert.deepEqual(problems.filter((p) => p.code === "unused_entry").map((p) => p.name).sort(), ["com.example:lib", "typescript"]);
});

test("a license outside the policy, or none, is refused", () => {
  const m = manifest();
  m.dependencies[1].license = "GPL-3.0-only";
  delete m.dependencies[0].license;
  const found = collectDirect([pkg(".", { name: "r", dependencies: { react: "19.3.0", typescript: "^5.6.3" } })]);
  const bad = reviewDependencies(found, m).filter((p) => p.code === "license_not_allowed").map((p) => p.name).sort();
  assert.deepEqual(bad, ["react", "typescript"]);
});

test("a missing or token reason is refused", () => {
  const m = manifest();
  m.dependencies[1].reason = "todo";
  m.dependencies[0].reason = "";
  const bad = reviewDependencies([], m).filter((p) => p.code === "missing_reason").map((p) => p.name).sort();
  assert.deepEqual(bad, ["react", "typescript"]);
});

test("a dependency listed twice, or an entry of the wrong shape, is reported", () => {
  const m = manifest();
  m.dependencies.push({ ...m.dependencies[1] });
  m.dependencies.push({ name: "x" });
  m.dependencies.push(null);
  const c = codes(reviewDependencies([], m));
  assert.ok(c.includes("duplicate_entry"));
  assert.ok(c.filter((x) => x === "malformed_manifest").length >= 2);
});

test("a malformed manifest is one clear problem, not a crash", () => {
  for (const bad of [null, {}, { dependencies: [] }, { policy: {}, dependencies: [] }, { policy: { allowedLicenses: [] } }, "x"]) {
    assert.deepEqual(codes(reviewDependencies([], bad)), ["malformed_manifest"]);
  }
});

test("scope must be runtime, dev or native", () => {
  const m = manifest();
  m.dependencies[1].scope = "whatever";
  assert.ok(reviewDependencies([], m).some((p) => p.code === "malformed_manifest" && p.name === "react"));
});

test("sources that do not come from the registry as a plain range are refused", () => {
  const specs = [
    "git+https://example.invalid/r.git", "github:user/repo", "user/repo", "https://example.invalid/x.tgz", "http://example.invalid/x.tgz",
    "file:../x", "link:../x", "portal:../x", "npm:other@^1.0.0", "git@example.invalid:u/r.git", "gitlab:u/r", "gist:abc",
  ];
  for (const spec of specs) {
    const found = collectDirect([pkg(".", { name: "r", dependencies: { react: spec } })]);
    assert.ok(codes(reviewDependencies(found, manifest())).includes("non_registry_spec"), spec);
  }
});

test("floating ranges are refused: *, latest, tags, empty, and Gradle + / SNAPSHOT", () => {
  for (const spec of ["*", "latest", "next", "", "x"]) {
    const found = collectDirect([pkg(".", { name: "r", dependencies: { react: spec } })]);
    const c = codes(reviewDependencies(found, manifest()));
    assert.ok(c.includes("floating_spec"), `[${spec}]`);
  }
  for (const v of ["1.+", "+", "latest.release", "2.0-SNAPSHOT"]) {
    const found = collectGradle(`implementation "com.example:lib:${v}"`, "d");
    assert.ok(codes(reviewDependencies(found, manifest())).includes("floating_spec"), v);
  }
  assert.ok(codes(reviewDependencies(collectGradle('implementation "com.example:lib"', "d"), manifest())).includes("floating_spec"));
});

test("a problem about a non-registry spec never prints the spec (a URL can carry a token)", () => {
  // Built in pieces so that the repository leak scan (which looks for credentials inside a URL) does not see a real-looking one in this file.
  const secretUrl = ["https://", "user", ":TOKEN-abc123xyz", "@example.invalid/pkg.tgz"].join("");
  const found = collectDirect([pkg(".", { name: "r", dependencies: { react: secretUrl } })]);
  const text = JSON.stringify(reviewDependencies(found, manifest()));
  assert.ok(!text.includes("TOKEN-abc123xyz"));
  assert.ok(!text.includes("example.invalid"));
});

test("isPlainRange accepts ordinary ranges only", () => {
  for (const ok of ["^1.2.3", "~1.2.3", "1.2.3", ">=1.0.0 <2.0.0", "1.x", "^1.0.0-beta.1", "19.3.0", "^1 || ^2"]) assert.equal(isPlainRange(ok), true, ok);
  for (const bad of ["*", "latest", "", "user/repo", "npm:x@1", "git+ssh://h/r", "workspace:*", "file:x", 5, undefined]) assert.equal(isPlainRange(bad), false, String(bad));
});

test("the output of the review is the same for the same input, whatever the order of the input", () => {
  const found = collectDirect([pkg(".", { name: "r", dependencies: { b: "1.0.0", a: "1.0.0", c: "1.0.0" } })]);
  const one = reviewDependencies(found, manifest());
  const two = reviewDependencies([...found].reverse(), manifest());
  assert.deepEqual(one, two);
});

// ---------------------------------------------------------------- licenses of the installed packages

test("licenseOf understands the three ways a package declares its license", () => {
  assert.equal(licenseOf({ license: " MIT " }), "MIT");
  assert.equal(licenseOf({ license: { type: "Apache-2.0", url: "x" } }), "Apache-2.0");
  assert.equal(licenseOf({ licenses: [{ type: "MIT" }, "ISC"] }), "MIT OR ISC");
  assert.equal(licenseOf({}), null);
  assert.equal(licenseOf(null), null);
});

test("verifyInstalledLicenses counts matches, reports a mismatch, and lists what is not installed", () => {
  const found = collectDirect([pkg("apps/m", { name: "m", dependencies: { react: "19.3.0" }, devDependencies: { typescript: "~6.0.3" } }), pkg(".", { name: "r", devDependencies: { typescript: "^5.6.3" } })]);
  const installed = { "apps/m|react": { license: "MIT" }, "apps/m|typescript": { license: "Apache-2.0" } };
  const result = verifyInstalledLicenses(found, manifest(), (dir, name) => installed[`${dir}|${name}`] ?? null);
  assert.equal(result.verified, 2);
  assert.deepEqual(result.unverified, ["typescript"]);
  assert.deepEqual(result.problems, []);

  const swapped = verifyInstalledLicenses(found, manifest(), () => ({ license: "GPL-3.0-only" }));
  assert.ok(swapped.problems.every((p) => p.code === "license_mismatch"));
  assert.equal(swapped.problems.length, 3);
  assert.ok(swapped.problems[0].detail.includes("GPL-3.0-only"));
});

// ---------------------------------------------------------------- lockfile and audit

test("parseLockImporters reads specifier and resolved version, without the peer suffix", () => {
  const lock = [
    "lockfileVersion: '9.0'", "", "importers:", "", "  .:", "    devDependencies:", "      typescript:", "        specifier: ^5.6.3", "        version: 5.9.3", "",
    "  apps/mobile:", "    dependencies:", "      '@sis/core':", "        specifier: workspace:*", "        version: link:../../packages/core",
    "      expo:", "        specifier: ^58.0.0", "        version: 58.1.1(@babel/core@7.29.17)(react@19.3.0)", "    devDependencies:",
    "      '@types/react':", "        specifier: ~19.3.0", "        version: 19.3.3", "", "packages:", "", "  typescript@5.9.3:", "    resolution: {integrity: x}",
  ].join("\n");
  const m = parseLockImporters(lock);
  assert.deepEqual(m.get(".|typescript"), { specifier: "^5.6.3", version: "5.9.3" });
  assert.deepEqual(m.get("apps/mobile|expo"), { specifier: "^58.0.0", version: "58.1.1" });
  assert.deepEqual(m.get("apps/mobile|@types/react"), { specifier: "~19.3.0", version: "19.3.3" });
  assert.equal(m.size, 4);
});

test("parseAudit reads a clean result, a result with advisories, and every kind of failure", () => {
  const clean = parseAudit(JSON.stringify({ advisories: {}, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 } } }));
  assert.deepEqual(clean, { status: "ok", counts: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 }, advisories: [] });

  const dirty = parseAudit(JSON.stringify({
    advisories: { 1: { module_name: "foo", severity: "high", title: "Bad | thing\nnewline `x`", github_advisory_id: "GHSA-aaaa", patched_versions: ">=1.2.3" } },
    metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 1, critical: 0 } },
  }));
  assert.equal(dirty.status, "ok");
  assert.equal(dirty.counts.high, 1);
  assert.ok(!/[|\n`]/.test(dirty.advisories[0].title), "registry text cannot break the document table");

  assert.deepEqual(parseAudit(""), { status: "failed", reason: "no_output" });
  assert.deepEqual(parseAudit("<html>"), { status: "failed", reason: "unparseable_output" });
  assert.deepEqual(parseAudit("{}"), { status: "failed", reason: "unexpected_format" });
  assert.deepEqual(parseAudit(JSON.stringify({ error: { code: "ERR_PNPM_AUDIT_BAD_RESPONSE", message: "https://secret.invalid/x" } })), { status: "failed", reason: "ERR_PNPM_AUDIT_BAD_RESPONSE" });
  assert.deepEqual(parseAudit(JSON.stringify({ error: { code: "bad code with spaces", message: "m" } })), { status: "failed", reason: "ERR_UNKNOWN" });
  assert.deepEqual(parseAudit(undefined), { status: "failed", reason: "no_output" });
});

test("renderDoc lists every dependency, is deterministic, and never calls a failed audit clean", () => {
  const m = manifest();
  const found = [...collectDirect([pkg(".", { name: "r", devDependencies: { typescript: "^5.6.3" } }), pkg("apps/m", { name: "m", dependencies: { react: "19.3.0" } })]), ...collectGradle('implementation "com.example:lib:1.6.0"', "apps/m/x")];
  const lock = new Map([[".|typescript", { version: "5.9.3" }], ["apps/m|react", { version: "19.3.0" }]]);
  const failed = { status: "failed", reason: "ERR_PNPM_AUDIT_BAD_RESPONSE" };
  const ok = { status: "ok", counts: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 }, advisories: [] };
  const a = renderDoc({ manifest: m, found, lock, audit: { all: failed, prod: ok }, date: "2026-12-12" });
  const b = renderDoc({ manifest: m, found, lock, audit: { all: failed, prod: ok }, date: "2026-12-12" });
  assert.equal(a, b);
  for (const name of ["typescript", "react", "com.example:lib"]) assert.ok(a.includes(`\`${name}\``), name);
  assert.ok(a.includes("5.9.3"));
  assert.ok(a.includes("NOT RUN / FAILED"));
  assert.ok(a.includes("ERR_PNPM_AUDIT_BAD_RESPONSE"));
  assert.ok(a.includes("no known vulnerabilities"));
  assert.equal(a.match(/no known vulnerabilities/g).length, 1, "only the audit that ran may say clean");
});

// ---------------------------------------------------------------- the real repository

test("THE REPOSITORY: every direct dependency of every workspace and every Gradle file is reviewed (this is the gate)", () => {
  const { problems, found } = checkRepository(ROOT);
  assert.deepEqual(problems, []);
  assert.ok(found.length >= 11, `only ${found.length} direct dependencies found: is the scan reading the repository?`);
  assert.ok(found.some((f) => f.ecosystem === "gradle" && f.name === "com.lambdapioneer.argon2kt:argon2kt"), "the Gradle file is scanned");
  assert.ok(found.some((f) => f.ecosystem === "npm" && f.name === "expo-sqlite"), "the mobile package is scanned");
});
