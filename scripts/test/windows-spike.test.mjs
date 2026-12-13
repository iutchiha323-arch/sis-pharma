// Tests for task 3.17 (Windows framework and encryption spike). They check the TEXT of the workflow and of the Rust files and run the two
// small helper scripts. They do NOT run Rust: the real test is the workflow `Windows cipher check` on a Windows runner.
// Run: node --test scripts/test/windows-spike.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildIco } from "../make-spike-icon.mjs";
import { partsOf, review, toMarkdown } from "../cargo-licenses.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, "utf8");
const wf = read(".github/workflows/windows-cipher.yml");
const ci = read(".github/workflows/ci.yml");
const lib = read("apps/windows-spike/cipher-check/src/lib.rs");
const tests = read("apps/windows-spike/cipher-check/tests/windows_cipher.rs");
const shell = read("apps/windows-spike/tauri-shell/src/main.rs");
const usesOf = (text) => [...text.matchAll(/^\s*-?\s*uses:\s*([^\s@]+)@(\S+)/gm)].map((m) => ({ action: m[1], ref: m[2] }));

// ---------------------------------------------------------------- workflow

test("the Windows workflow is manual only, read-only, secret-free and runs on a Windows runner", () => {
  const on = /^on:\n((?:[ \t]+.*\n)+)/m.exec(wf)?.[1] ?? "";
  assert.deepEqual(on.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")), ["workflow_dispatch:"]);
  assert.match(wf, /^permissions:\n\s+contents: read\n/m);
  assert.doesNotMatch(wf, /secrets\./);
  assert.doesNotMatch(wf, /pull_request_target/);
  assert.equal((wf.match(/runs-on: windows-latest/g) ?? []).length, 2, "both jobs run on Windows");
  assert.doesNotMatch(wf, /runs-on: (ubuntu|macos)/);
  assert.equal((wf.match(/timeout-minutes: \d+/g) ?? []).length, 2, "every job has a timeout");
});

test("every action is pinned by major version and equals the version ci.yml already uses (or is only used here)", () => {
  const ciVersions = new Map(usesOf(ci).map((u) => [u.action, u.ref]));
  const used = usesOf(wf);
  assert.ok(used.length >= 3);
  for (const u of used) {
    assert.match(u.ref, /^v\d+$/, `${u.action} must be pinned to a major version`);
    if (ciVersions.has(u.action)) assert.equal(u.ref, ciVersions.get(u.action), `${u.action} differs from ci.yml`);
  }
  assert.deepEqual([...new Set(used.map((u) => u.action))].sort(), ["actions/checkout", "actions/setup-node", "actions/upload-artifact"]);
});

test("the workflow runs the encryption tests and builds the Tauri shell, in that order, and names Strawberry Perl", () => {
  assert.ok(wf.indexOf("cargo test --manifest-path apps/windows-spike/Cargo.toml -p sis-cipher-check") > 0);
  assert.ok(wf.indexOf("cargo build --manifest-path apps/windows-spike/Cargo.toml -p sis-tauri-shell") > wf.indexOf("cargo test"));
  assert.match(wf, /OPENSSL_SRC_PERL: C:\/Strawberry\/perl\/bin\/perl\.exe/);
  assert.match(wf, /scripts\/cargo-licenses\.mjs/);
  assert.match(wf, /It was NOT started/, "the summary must say the shell was not run");
});

// ---------------------------------------------------------------- the Rust files (text rules)

test("SQLCipher is compiled in and the crate uses no plain 'bundled' SQLite", () => {
  const manifest = read("apps/windows-spike/cipher-check/Cargo.toml");
  assert.match(manifest, /features = \["bundled-sqlcipher-vendored-openssl"\]/);
  assert.doesNotMatch(manifest, /"bundled"/);
  assert.match(read("apps/windows-spike/tauri-shell/Cargo.toml"), /sis-cipher-check = \{ path = "\.\.\/cipher-check" \}/);
  assert.match(read("apps/windows-spike/Cargo.toml"), /members = \["cipher-check", "tauri-shell"\]/);
});

test("the key rule equals the one in packages/db/src/encryption.ts and the cipher is verified, not assumed", () => {
  assert.match(read("packages/db/src/encryption.ts"), /KEY_FORMAT = \/\^\[0-9a-f\]\{64\}\$\//);
  assert.match(lib, /key\.len\(\) == 64/);
  assert.match(lib, /is_ascii_digit\(\) \|\| \(b'a'\.\.=b'f'\)\.contains\(&b\)/, "lowercase hex only");
  assert.match(lib, /PRAGMA cipher_version/);
  assert.match(lib, /CipherUnavailable/);
  assert.match(lib, /WrongKey/);
  // the key is validated before the file is opened
  assert.ok(lib.indexOf("key_is_valid(key)") < lib.indexOf("Connection::open(path)"));
});

test("no key is written, stored or printed by the Rust code; no unsafe code", () => {
  for (const [name, code] of [["lib.rs", lib], ["windows_cipher.rs", tests], ["main.rs", shell]]) {
    assert.doesNotMatch(code, /["'][0-9a-f]{64}["']/i, `${name}: a 64-hex literal`);
    assert.doesNotMatch(code, /\bunsafe\b/, `${name}: unsafe`);
    assert.doesNotMatch(code, /(println|eprintln|dbg|print)!\([^)]*\bkey\b/, `${name}: prints a key`);
    assert.doesNotMatch(code, /std::fs::write|File::create/, `${name}: writes a file itself`);
  }
  assert.doesNotMatch(lib, /println!|eprintln!|dbg!/, "the library prints nothing");
  assert.match(tests, /getrandom::getrandom/, "test keys come from the system random source");
});

test("the seven encryption tests exist, including the control that proves the scan can see plain text", () => {
  const names = [...tests.matchAll(/#\[test\]\s*fn (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(names, [
    "the_cipher_is_really_in_this_build", "data_is_kept_and_read_back_after_a_reopen", "the_file_on_disk_holds_no_readable_text",
    "the_scan_itself_can_see_plain_text", "a_wrong_key_is_refused_and_a_missing_key_does_not_open_it", "malformed_keys_are_refused_before_anything_is_opened",
    "paths_with_arabic_letters_and_spaces_work",
  ]);
  assert.match(wf, /\(7 tests\)/, "the workflow summary count equals the number of tests");
  for (const needle of ["-wal", "-journal", "CREATE TABLE", "SQLite format 3"]) assert.ok(tests.includes(needle), needle);
});

test("the Tauri shell exposes one command and does not open any outside address", () => {
  assert.equal((shell.match(/#\[tauri::command\]/g) ?? []).length, 1);
  const conf = JSON.parse(read("apps/windows-spike/tauri-shell/tauri.conf.json"));
  assert.equal(conf.app.security.csp, "default-src 'self'");
  assert.equal(conf.build.frontendDist, "./dist");
  assert.doesNotMatch(JSON.stringify(conf), /https?:\/\//);
});

test("Rust output and the generated icon are git-ignored", () => {
  const ignored = new Set(read(".gitignore").split("\n").map((l) => l.trim()));
  for (const rule of ["apps/windows-spike/target/", "apps/windows-spike/tauri-shell/icons/"]) assert.ok(ignored.has(rule), rule);
});

// ---------------------------------------------------------------- helper scripts

test("buildIco makes a valid 32x32 32-bit icon and refuses a bad size", () => {
  const ico = buildIco();
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 1);
  assert.equal(ico[6], 32);
  assert.equal(ico.readUInt16LE(12), 32);
  const bytes = ico.readUInt32LE(14);
  assert.equal(ico.readUInt32LE(18), 22);
  assert.equal(22 + bytes, ico.length, "the declared image size matches the file");
  assert.equal(ico.readUInt32LE(22), 40);
  assert.equal(ico.readInt32LE(22 + 8), 64, "the header height counts color and mask rows");
  for (const bad of [0, 15, 257, 1.5, NaN, "32"]) assert.throws(() => buildIco(bad), RangeError);
});

test("partsOf and review accept known licenses, and reject a missing or a restrictive one", () => {
  assert.deepEqual(partsOf("MIT AND Apache-2.0"), ["MIT", "Apache-2.0"]);
  const meta = { packages: [
    { name: "a", version: "1.0.0", license: "MIT OR Apache-2.0" },
    { name: "b", version: "1.0.0", license: "MIT/Apache-2.0" },
    { name: "c", version: "1.0.0", license: "Apache-2.0 WITH LLVM-exception" },
    { name: "d", version: "1.0.0", license: "(MIT OR Apache-2.0) AND Unicode-3.0" },
    { name: "sis-cipher-check", version: "0.0.0", license: null },
  ] };
  const ok = review(meta);
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.rows.map((r) => r.name), ["a", "b", "c", "d"], "our own crates are not listed as third-party");
  const bad = review({ packages: [
    { name: "none", version: "1.0.0", license: null },
    { name: "empty", version: "1.0.0", license: "  " },
    { name: "copyleft", version: "1.0.0", license: "GPL-3.0-only" },
    { name: "both", version: "1.0.0", license: "MIT AND GPL-3.0-only" },
  ] });
  assert.equal(bad.problems.length, 4);
  assert.match(toMarkdown(bad), /PROBLEMS:/);
  assert.deepEqual(review({}).rows, []);
});

// ---------------------------------------------------------------- honesty of the documents

test("the decision document states the Windows run result with its evidence, and claims nothing beyond it", () => {
  const doc = read("docs/windows/WINDOWS-FRAMEWORK.md");
  assert.match(doc, /STATUS: CONFIRMED BY ONE RUN on a GitHub Windows runner/);
  assert.match(doc, /NOT yet tested on a\nreal Windows 10 or 11 PC/);
  assert.match(doc, /\| Job `encryption` on windows-latest \| PASSED, 7 of 7 tests/);
  assert.match(doc, /\| Job `tauri-shell` on windows-latest \| PASSED/);
  assert.match(doc, /\| SQLCipher version printed \| NOT SEEN \|/, "the version line was never reported: it must not be invented");
  assert.match(doc, /commit 1e5e64c/);
  assert.match(doc, /NOT started: a runner has no screen/);
  assert.match(doc, /Cargo\.lock` is still NOT committed/);
  assert.doesNotMatch(doc, /\| NOT RUN \|/, "no row may still say NOT RUN");
  const arch = read("docs/ARCHITECTURE.md");
  assert.match(arch, /## Stage 3\.17 - Windows framework and encryption test \(DONE ON A WINDOWS RUNNER; REAL PC NOT TESTED\)/);
  assert.match(arch, /DECISION: Tauri 2 is the Windows framework for 3\.18/);
  assert.ok(existsSync(`${ROOT}docs/SPEC.md`));
});
