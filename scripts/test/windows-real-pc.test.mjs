// Tests for task 3.18.5 (the real PC check: collector, verifier, record, notice flag). They do NOT run PowerShell and do NOT touch a PC:
// the real check is the owner's, with docs/windows/REAL-PC-CHECK.md. They check the TEXT of the collector (it only reads, never asks, never
// uses the network), the decisions of the verifier on made-up reports, and that the notice flag always agrees with the record.
// Run: node --test scripts/test/windows-real-pc.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { addRun, emptyResult, evaluate, parseManual, setFlag, FLAG_LINE_OFF, FLAG_LINE_ON } from "../verify-windows-pc-report.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, "utf8");
const ps = read("scripts/windows-pc-check.ps1");
const psCode = ps.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");

const SHA = "a".repeat(64);
const goodAfter = () => ({
  tool: "windows-pc-check", version: 1, stage: "after", takenAt: "2026-12-20T10:00:00Z",
  system: { caption: "Microsoft Windows 11 Pro", version: "10.0.22631", build: "22631", architecture: "64-bit", productType: 1, language: "ar-SA" },
  webview2: "131.0.2903.70",
  exe: { found: true, name: "sis-windows-app.exe", bytes: 123456, sha256: SHA, signature: "NotSigned", downloadedMark: true },
  database: { folderExists: true, fileExists: true, bytes: 40960, plainSqliteHeader: false, readableMarkers: [] },
  credential: { names: [], databaseKey: true, secrets: ["secret-v1.sis.session", "secret-v1.auditkey.sis-pharma.db", "secret-v1.auditcp.sis-pharma.db.p1"] },
});
const goodBefore = () => ({ ...goodAfter(), stage: "before", database: { folderExists: false, fileExists: false }, credential: { names: [], databaseKey: false, secrets: [] } });
const goodManual = () => parseManual({ "window-opened": "yes", title: "SIS PHARMA (preview) - SQLCipher 4.6.1", signin: "ok", reopen: "ok", "argon-ms": "1800", machine: "Office PC" }).manual;
const failedIds = (r) => r.checks.filter((c) => c.gate && !c.ok).map((c) => c.id);

test("the collector only reads: no network, no question, no secret value, no program start, no change of the PC", () => {
  for (const bad of [/Invoke-WebRequest|Invoke-RestMethod|Net\.WebClient|Start-BitsTransfer|curl|wget|\bnc\b|Test-NetConnection/i, /Read-Host|\bpause\b|Get-Credential|\$Host\.UI\.Prompt|\[Console\]::ReadLine/i,
    /CredRead|CredEnumerate|Runtime\.InteropServices|Add-Type|DllImport|vaultcmd|\bmimikatz/i, /cmdkey(\.exe)?\s+\/(add|delete|generic|pass)/i,
    /Start-Process|Invoke-Expression|\biex\b|Invoke-Command|Start-Job|Register-ScheduledTask/i, /Remove-Item|Set-ItemProperty|New-ItemProperty|Set-Content|Add-Content|Out-File|New-Item|Set-ExecutionPolicy|Stop-Process|Restart-/i,
    /ConvertTo-SecureString|password|token/i]) assert.doesNotMatch(psCode, bad, String(bad));
  assert.match(psCode, /\$ErrorActionPreference = "Continue"/);
  assert.match(psCode, /cmdkey\.exe \/list/, "the only call of cmdkey lists names");
  assert.equal((psCode.match(/WriteAllText\(/g) ?? []).length, 1, "exactly one file is written: the report");
  assert.match(psCode, /FileShare\]::ReadWrite/, "the database is read with sharing, so a running app is never blocked");
  assert.match(psCode, /67108864/, "the scan has a size limit");
  assert.doesNotMatch(psCode, /Encoding\]::Latin1/, "Windows PowerShell 5.1 has no Encoding.Latin1");
});

test("the collector looks at the places the Windows app uses and reports names only", () => {
  assert.match(psCode, /com\.sispharma\.windows/);
  assert.match(psCode, /sis-pharma\.db/);
  assert.match(psCode, /\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5\}/, "the WebView2 runtime id");
  assert.match(psCode, /database-key-v1/);
  assert.match(psCode, /secret-v1\./);
  assert.match(psCode, /ProductType/);
  assert.match(psCode, /Get-AuthenticodeSignature/);
  assert.match(psCode, /Zone\.Identifier/);
  const tauri = read("apps/windows/app/tauri.conf.json");
  assert.match(tauri, /"identifier": "com\.sispharma\.windows"/, "the folder name the collector reads is the Tauri identifier");
  assert.match(read("apps/windows/keystore/src/lib.rs"), /SERVICE: &str = "SIS PHARMA"/);
  assert.match(read("apps/windows/keystore/src/lib.rs"), /KEY_ACCOUNT: &str = "database-key-v1"/);
  assert.match(read("apps/windows/keystore/src/named_store.rs"), /SECRET_ACCOUNT_PREFIX: &str = "secret-v1\."/);
  assert.match(read("apps/windows/db/src/database.rs"), /DATABASE_FILE: &str = "sis-pharma\.db"/);
});

test("a good report from a real PC passes", () => {
  const r = evaluate({ after: goodAfter(), before: goodBefore(), manual: goodManual() });
  assert.deepEqual(failedIds(r), []);
  assert.equal(r.passed, true);
  assert.equal(r.info.isWindows11, true);
  assert.equal(r.info.isOldWindows10, false);
});

test("each failure is caught and nothing passes by default", () => {
  const cases = [
    ["a server or a CI runner", (a) => { a.system.productType = 3; a.system.caption = "Microsoft Windows Server 2025 Datacenter"; }, "real_pc"],
    ["a server named in the caption only", (a) => { a.system.caption = "Microsoft Windows Server 2022"; }, "real_pc"],
    ["WebView2 missing", (a) => { a.webview2 = null; }, "webview2"],
    ["no database file", (a) => { a.database.fileExists = false; }, "db_exists"],
    ["plain SQLite header", (a) => { a.database.plainSqliteHeader = true; }, "db_no_plain_header"],
    ["header answer missing", (a) => { delete a.database.plainSqliteHeader; }, "db_no_plain_header"],
    ["readable text found", (a) => { a.database.readableMarkers = ["CREATE TABLE"]; }, "db_no_readable_text"],
    ["readable text in the wal file", (a) => { a.database["sis-pharma.db-wal"] = ["audit_events"]; }, "db_side_files"],
    ["markers not an array", (a) => { a.database.readableMarkers = "none"; }, "db_no_readable_text"],
    ["database key not in Credential Manager", (a) => { a.credential.databaseKey = false; }, "cred_db_key"],
    ["session token not stored", (a) => { a.credential.secrets = ["secret-v1.auditkey.sis-pharma.db"]; }, "cred_session"],
    ["audit key not stored", (a) => { a.credential.secrets = ["secret-v1.sis.session"]; }, "cred_audit_key"],
    ["report taken before sign-in", (a) => { a.stage = "before"; }, "after_stage"],
    ["no program file", (a) => { a.exe = { found: false }; }, "exe_found"],
    ["bad hash", (a) => { a.exe.sha256 = "xyz"; }, "exe_found"],
  ];
  for (const [name, change, id] of cases) {
    const a = goodAfter();
    change(a);
    const r = evaluate({ after: a, manual: goodManual() });
    assert.equal(r.passed, false, name);
    assert.ok(failedIds(r).includes(id), `${name}: expected ${id}, got ${failedIds(r)}`);
  }
  for (const junk of [null, {}, [], "x", { tool: "other", version: 1, system: {} }, { tool: "windows-pc-check", version: 2, system: {} }]) assert.equal(evaluate({ after: junk, manual: goodManual() }).passed, false);
});

test("what the owner saw is required and exact", () => {
  const m = goodManual();
  const cases = [
    ["window did not open", { ...m, windowOpened: "no" }, "window_opened"],
    ["window answer missing", { ...m, windowOpened: undefined }, "window_opened"],
    ["title without a version", { ...m, title: "SIS PHARMA (preview)" }, "title_cipher"],
    ["title says SQLCipher is not available", { ...m, title: "SIS PHARMA (preview) - SQLCipher is NOT available" }, "title_cipher"],
    ["sign-in failed", { ...m, signin: "failed" }, "signin"],
    ["reopen failed", { ...m, reopen: "failed" }, "reopen"],
    ["no time recorded", { ...m, argonMs: undefined }, "argon_ms"],
  ];
  for (const [name, manual, id] of cases) {
    const r = evaluate({ after: goodAfter(), manual });
    assert.equal(r.passed, false, name);
    assert.ok(failedIds(r).includes(id), name);
  }
  assert.equal(evaluate({ after: goodAfter(), manual: undefined }).passed, false);
  const bad = parseManual({ signin: "maybe", "argon-ms": "fast", "window-opened": "sure", reopen: "", smartscreen: "red" });
  assert.equal(bad.problems.length, 5);
  assert.equal(parseManual({ "argon-ms": "-5" }).problems.length, 1);
  assert.equal(parseManual({}).manual.oldWindows10, "not_tested");
});

test("a different program in the two reports fails; a slow password check and an unsigned program are notes, not failures", () => {
  const before = goodBefore();
  before.exe.sha256 = "b".repeat(64);
  assert.ok(failedIds(evaluate({ after: goodAfter(), before, manual: goodManual() })).includes("same_program"));
  const dirty = goodBefore();
  dirty.database = { fileExists: true };
  const r1 = evaluate({ after: goodAfter(), before: dirty, manual: goodManual() });
  assert.equal(r1.passed, true);
  assert.equal(r1.checks.find((c) => c.id === "fresh_start").ok, false, "shown as a note");
  const slow = { ...goodManual(), argonMs: 9000 };
  const r2 = evaluate({ after: goodAfter(), manual: slow });
  assert.equal(r2.passed, true);
  assert.equal(r2.checks.find((c) => c.id === "argon_speed").ok, false);
  assert.equal(r2.checks.find((c) => c.id === "argon_speed").gate, false);
});

test("old Windows 10 is recognised by the build number and never guessed", () => {
  const a = goodAfter();
  a.system.caption = "Microsoft Windows 10 Pro";
  a.system.build = "18363";
  assert.equal(evaluate({ after: a, manual: goodManual() }).info.isOldWindows10, true);
  a.system.build = "19045";
  assert.equal(evaluate({ after: a, manual: goodManual() }).info.isOldWindows10, false);
  a.system.build = "unknown";
  assert.equal(evaluate({ after: a, manual: goodManual() }).info.isOldWindows10, false);
});

test("the record: status and coverage come only from passed runs; failed runs are kept; at most 20 runs", () => {
  let doc = emptyResult();
  assert.equal(doc.status, "not_run");
  const failedRun = { date: "2026-12-20", machine: "A", passed: false, info: { isWindows11: true }, failed: ["signin"] };
  doc = addRun(doc, failedRun);
  assert.equal(doc.status, "not_passed");
  assert.deepEqual(doc.coverage, { windows11: false, windows10: false, oldWindows10: false });
  doc = addRun(doc, { date: "2026-12-21", machine: "B", passed: true, info: { isWindows11: true, isWindows10: false, isOldWindows10: false }, failed: [] });
  assert.equal(doc.status, "passed");
  assert.deepEqual(doc.coverage, { windows11: true, windows10: false, oldWindows10: false });
  assert.equal(doc.runs.length, 2);
  for (let i = 0; i < 30; i++) doc = addRun(doc, failedRun);
  assert.equal(doc.runs.length, 20);
  assert.equal(addRun(null, failedRun).runs.length, 1);
  assert.equal(addRun({ runs: "x" }, failedRun).runs.length, 1);
});

test("setFlag changes exactly one line, only when it finds it exactly once", () => {
  const src = `a\n${FLAG_LINE_OFF}\nb`;
  assert.equal(setFlag(src, true), `a\n${FLAG_LINE_ON}\nb`);
  assert.equal(setFlag(setFlag(src, true), false), src);
  assert.equal(setFlag(src, false), src);
  assert.equal(setFlag("nothing here", true), null);
  assert.equal(setFlag(`${FLAG_LINE_OFF}\n${FLAG_LINE_OFF}`, true), null);
});

test("the notice flag always agrees with the record: ON only when the record says passed, and the record only says passed with a real run behind it", () => {
  const result = JSON.parse(read("docs/windows/REAL-PC-RESULT.json"));
  const source = read("packages/ui/src/web-platform.ts");
  const lines = source.split("\n").filter((l) => l === FLAG_LINE_OFF || l === FLAG_LINE_ON);
  assert.equal(lines.length, 1, "exactly one flag line");
  const on = lines[0] === FLAG_LINE_ON;
  assert.equal(on, result.status === "passed");
  assert.ok(["not_run", "not_passed", "passed"].includes(result.status));
  assert.equal(result.schema, 1);
  if (result.status === "not_run") assert.deepEqual(result.runs, []);
  if (result.status === "passed") {
    const ok = result.runs.filter((r) => r.passed === true);
    assert.ok(ok.length >= 1);
    for (const r of ok) { assert.deepEqual(r.failed, []); assert.equal(r.info.isWindows10 || r.info.isWindows11, true, "a real Windows 10 or 11 PC"); assert.ok(!/server/i.test(r.info.caption)); }
  }
  if (result.status !== "not_run") assert.ok(result.runs.length >= 1);
  assert.equal(result.coverage.oldWindows10, result.runs.some((r) => r.passed === true && r.info?.isOldWindows10 === true), "old Windows 10 is claimed only when a passed run was on one");
});

test("the notice wording is wired to the flag in both places and the other lines are unchanged", () => {
  const src = read("packages/ui/src/web-platform.ts");
  assert.match(src, /words\.windowsPreview, WINDOWS_REAL_PC_CHECKED \? words\.windowsDatabaseChecked : words\.windowsDatabase, words\.windowsSecretStore, words\.windowsNoBackup, words\.windowsSession/);
  assert.match(src, /if \(platform === "windows"\) return true;/, "the notice is never removed for Windows");
});

test("the documents say plainly that no real PC has been checked, and the record file is valid", () => {
  const doc = read("docs/windows/REAL-PC-CHECK.md");
  assert.match(doc, /NO real PC has been checked yet/);
  assert.match(doc, /Not proved/);
  assert.match(doc, /old Windows 10/i);
  assert.match(doc, /windows-pc-check\.ps1/);
  assert.match(doc, /verify-windows-pc-report\.mjs/);
  const app = read("docs/windows/WINDOWS-APP.md");
  assert.match(app, /^\| 3\.18\.5 \|.*\|$/m);
  assert.match(app, /## What 3\.18\.5 contains/);
  assert.match(app, /## Not verified in 3\.18\.5/);
  assert.doesNotMatch(app, /database (is|are) encrypted on Windows|works on Windows 1[01]|runs on a real PC|is safe on Windows/i);
  assert.match(read("docs/ARCHITECTURE.md"), /^- 3\.18\.5 \(CHECK LIST AND TOOLS WRITTEN; NO REAL PC CHECKED YET\)/m);
  JSON.parse(read("docs/windows/REAL-PC-RESULT.json"));
});
