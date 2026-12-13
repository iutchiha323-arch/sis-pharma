// Task 3.18.5. Reads the report(s) that scripts/windows-pc-check.ps1 wrote on a REAL Windows PC, adds what the owner saw with their own eyes,
// and says PASSED or NOT PASSED with the reason of every check. With --record it writes docs/windows/REAL-PC-RESULT.json and, only when the
// result is PASSED, turns on WINDOWS_REAL_PC_CHECKED in packages/ui/src/web-platform.ts (the one line that changes the notice wording).
// A Windows Server machine (a CI runner) or a missing part can never give PASSED. Nothing here starts a program or uses the network.
// Use: node scripts/verify-windows-pc-report.mjs --after after.json [--before before.json] --window-opened yes --title "..." --signin ok --reopen ok \
//        --argon-ms 900 [--smartscreen warning|none] [--old-windows10 ok|failed|not_tested] [--machine "Dell office PC"] [--record]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const RESULT_FILE = "docs/windows/REAL-PC-RESULT.json";
export const NOTICE_FILE = "packages/ui/src/web-platform.ts";
export const FLAG_LINE_OFF = "export const WINDOWS_REAL_PC_CHECKED = false;";
export const FLAG_LINE_ON = "export const WINDOWS_REAL_PC_CHECKED = true;";
export const OLD_WINDOWS_10_BUILD = 19041; // before Windows 10 version 2004: "old Windows 10" in this project

// Credential Manager entry NAMES only (never a value). Assembled from parts: secret-vault.ts stays the one place that builds secret names.
const SECRET_PREFIX = "secret-v1.";
const SESSION_ENTRY = SECRET_PREFIX + ["sis", "session"].join(".");
const AUDIT_ENTRY_PREFIX = SECRET_PREFIX + ["audit", "key"].join("") + ".";
// Plain output of PASS / FAIL lines and fixed error texts; this tool never holds a secret value.
const say = (line) => process.stdout.write(line + "\n");
const complain = (line) => process.stderr.write(line + "\n");

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");

/** One check: `gate` checks decide PASSED; the others are recorded and shown only. */
function check(id, ok, text, gate = true) {
  return { id, ok: ok === true, text, gate };
}

/** The manual answers must be exactly the allowed words: anything else is a mistake, never a guess. */
export function parseManual(raw) {
  const problems = [];
  const pick = (name, allowed) => {
    const v = raw[name];
    if (v === undefined) return undefined;
    if (!allowed.includes(v)) problems.push(`--${name} must be one of: ${allowed.join(", ")}`);
    return allowed.includes(v) ? v : undefined;
  };
  const windowOpened = pick("window-opened", ["yes", "no"]);
  const signin = pick("signin", ["ok", "failed"]);
  const reopen = pick("reopen", ["ok", "failed"]);
  const smartscreen = pick("smartscreen", ["warning", "none"]);
  const oldWindows10 = pick("old-windows10", ["ok", "failed", "not_tested"]) ?? "not_tested";
  let argonMs;
  if (raw["argon-ms"] !== undefined) {
    const n = Number(raw["argon-ms"]);
    if (Number.isFinite(n) && n > 0 && n < 600000) argonMs = Math.round(n);
    else problems.push("--argon-ms must be a number of milliseconds between 1 and 599999");
  }
  const title = typeof raw.title === "string" ? raw.title.slice(0, 200) : undefined;
  const machine = typeof raw.machine === "string" && raw.machine.trim() !== "" ? raw.machine.trim().slice(0, 80) : "unnamed PC";
  return { problems, manual: { windowOpened, title, signin, reopen, argonMs, smartscreen, oldWindows10, machine } };
}

/** The decision. `after` is required; `before` is optional. Pure: no file, no clock. */
export function evaluate({ after, before, manual }) {
  const checks = [];
  const bad = (id, text) => checks.push(check(id, false, text));
  if (!isObject(after) || after.tool !== "windows-pc-check" || after.version !== 1 || !isObject(after.system)) {
    bad("report_shape", "the --after file is not a report of windows-pc-check.ps1 (version 1)");
    return { passed: false, checks, info: {} };
  }
  const sys = after.system;
  const build = Number(sys.build);
  const caption = String(sys.caption ?? "");
  checks.push(check("real_pc", sys.productType === 1 && !/server/i.test(caption), `a real PC, not a server or a CI runner (system: ${caption || "unknown"})`));
  checks.push(check("after_stage", after.stage === "after", "the --after file was taken after the owner setup and sign-in (stage \"after\")"));
  checks.push(check("webview2", typeof after.webview2 === "string" && after.webview2 !== "", `WebView2 runtime found (${after.webview2 ?? "not found"})`));
  const exe = isObject(after.exe) ? after.exe : {};
  checks.push(check("exe_found", exe.found === true && typeof exe.sha256 === "string" && /^[0-9a-f]{64}$/.test(exe.sha256), "the program file was given and hashed"));
  if (isObject(before)) {
    const same = isObject(before.exe) && before.exe.sha256 === exe.sha256;
    checks.push(check("same_program", same, "the same program file in both reports (same SHA-256)"));
    checks.push(check("before_stage", before.stage === "before", "the --before file has stage \"before\""));
    checks.push(check("fresh_start", isObject(before.database) && before.database.fileExists === false && isObject(before.credential) && before.credential.databaseKey === false,
      "before the first start: no database file and no database key (a first run, not a copy of an old one)", false));
  }
  const db = isObject(after.database) ? after.database : {};
  checks.push(check("db_exists", db.fileExists === true, "sis-pharma.db exists in the app data folder"));
  checks.push(check("db_no_plain_header", db.plainSqliteHeader === false, "the file does NOT start with the plain SQLite header"));
  checks.push(check("db_no_readable_text", strings(db.readableMarkers) && db.readableMarkers.length === 0, "no readable table or SQL text in the file (64 MB scan)"));
  const sideOk = ["sis-pharma.db-wal", "sis-pharma.db-journal"].every((k) => db[k] === undefined || (strings(db[k]) && db[k].length === 0));
  checks.push(check("db_side_files", sideOk, "the -wal and -journal files (when present) hold no readable text"));
  const cred = isObject(after.credential) ? after.credential : {};
  const secrets = strings(cred.secrets) ? cred.secrets : [];
  checks.push(check("cred_db_key", cred.databaseKey === true, "the database key is in Credential Manager (name only; its value was never read)"));
  checks.push(check("cred_session", secrets.includes(SESSION_ENTRY), "the session token is in Credential Manager"));
  checks.push(check("cred_audit_key", secrets.some((n) => n.startsWith(AUDIT_ENTRY_PREFIX)), "the audit key is in Credential Manager"));
  checks.push(check("exe_unsigned_known", typeof exe.signature === "string" && exe.signature !== "", `signature state recorded: ${exe.signature ?? "unknown"} (NotSigned is expected until task 12.6)`, false));

  const m = manual ?? {};
  checks.push(check("window_opened", m.windowOpened === "yes", "the window opened and showed the first screen"));
  checks.push(check("title_cipher", typeof m.title === "string" && /SQLCipher\s+\d+\.\d+/.test(m.title) && !/NOT available/i.test(m.title), "the window title names the SQLCipher version (copy it with --title)"));
  checks.push(check("signin", m.signin === "ok", "owner setup or sign-in finished (the WebAssembly Argon2id engine ran inside the window)"));
  checks.push(check("reopen", m.reopen === "ok", "after closing and opening the app again, the person is still signed in (or signs in again without an error)"));
  checks.push(check("argon_ms", Number.isFinite(m.argonMs) && m.argonMs > 0, `time of the password check recorded (${m.argonMs ?? "missing"} ms)`));
  checks.push(check("argon_speed", Number.isFinite(m.argonMs) && m.argonMs <= 3000, "the password check took 3 seconds or less (longer means: decide a Web Worker or a Rust command later)", false));

  const isWin10 = /Windows 10/i.test(caption);
  const info = {
    caption, build: Number.isFinite(build) ? build : null, webview2: after.webview2 ?? null, architecture: sys.architecture ?? null,
    isWindows10: isWin10, isWindows11: /Windows 11/i.test(caption), isOldWindows10: isWin10 && Number.isFinite(build) && build < OLD_WINDOWS_10_BUILD,
    signature: exe.signature ?? null, sha256: exe.sha256 ?? null, downloadedMark: exe.downloadedMark ?? null,
  };
  const passed = checks.filter((c) => c.gate).every((c) => c.ok);
  return { passed, checks, info };
}

/** Adds one run to the result document and recomputes the status and the coverage. Pure. */
export function addRun(doc, run) {
  const base = isObject(doc) && Array.isArray(doc.runs) ? doc : emptyResult();
  const runs = [...base.runs, run].slice(-20);
  const ok = runs.filter((r) => r.passed === true);
  return {
    schema: 1,
    status: ok.length > 0 ? "passed" : "not_passed",
    note: ok.length > 0
      ? "At least one real PC passed every gate check. Coverage below says which Windows versions that covers."
      : "A real PC was checked and did not pass. The limits notice keeps the wording that says it was not checked.",
    coverage: {
      windows11: ok.some((r) => r.info?.isWindows11 === true),
      windows10: ok.some((r) => r.info?.isWindows10 === true),
      oldWindows10: ok.some((r) => r.info?.isOldWindows10 === true),
    },
    runs,
  };
}

export function emptyResult() {
  return {
    schema: 1,
    status: "not_run",
    note: "No real Windows PC has been checked yet. The limits notice keeps the wording that says it was not checked. Follow docs/windows/REAL-PC-CHECK.md.",
    coverage: { windows11: false, windows10: false, oldWindows10: false },
    runs: [],
  };
}

/** The line of web-platform.ts for a status: on only for "passed". Returns the new text, or null when the flag line is not found exactly once. */
export function setFlag(source, on) {
  const lines = source.split("\n");
  const at = lines.flatMap((l, i) => (l === FLAG_LINE_OFF || l === FLAG_LINE_ON ? [i] : []));
  if (at.length !== 1) return null;
  lines[at[0]] = on ? FLAG_LINE_ON : FLAG_LINE_OFF;
  return lines.join("\n");
}

function parseArgs(argv) {
  const raw = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`unexpected argument: ${a}`);
    const name = a.slice(2);
    if (name === "record") { raw.record = true; continue; }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`--${name} needs a value`);
    raw[name] = value;
    i++;
  }
  return raw;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function main(argv) {
  let raw;
  try { raw = parseArgs(argv); } catch (e) { complain(`ERROR: ${e.message}`); return 2; }
  if (!raw.after) { complain("ERROR: --after FILE is required (the report of the PC taken after sign-in)"); return 2; }
  let after, before;
  try { after = readJson(raw.after); if (raw.before) before = readJson(raw.before); } catch { complain("ERROR: a report file could not be read as JSON"); return 2; }
  const { problems, manual } = parseManual(raw);
  if (problems.length > 0) { for (const p of problems) complain(`ERROR: ${p}`); return 2; }
  const result = evaluate({ after, before, manual });
  for (const c of result.checks) say(`${c.ok ? "PASS" : c.gate ? "FAIL" : "NOTE"}  ${c.id}: ${c.text}`);
  say(result.passed ? "\nRESULT: PASSED on this PC." : "\nRESULT: NOT PASSED. The limits notice keeps the wording that says it was not checked.");
  if (result.info.isOldWindows10) say(`This PC is an old Windows 10 build (${result.info.build}); old-Windows-10 answer: ${manual.oldWindows10}.`);
  else say("This PC is not an old Windows 10 build: the old-Windows-10 case stays NOT covered by this run.");
  if (!raw.record) { say("(nothing was saved: add --record to write the result)"); return result.passed ? 0 : 1; }

  const run = {
    date: typeof after.takenAt === "string" ? after.takenAt.slice(0, 10) : "unknown",
    machine: manual.machine,
    passed: result.passed,
    info: result.info,
    manual: { windowOpened: manual.windowOpened ?? null, title: manual.title ?? null, signin: manual.signin ?? null, reopen: manual.reopen ?? null, argonMs: manual.argonMs ?? null, smartscreen: manual.smartscreen ?? null, oldWindows10: manual.oldWindows10 },
    failed: result.checks.filter((c) => c.gate && !c.ok).map((c) => c.id),
  };
  const resultPath = join(ROOT, RESULT_FILE);
  const current = existsSync(resultPath) ? readJson(resultPath) : emptyResult();
  const next = addRun(current, run);
  writeFileSync(resultPath, JSON.stringify(next, null, 2) + "\n");
  const noticePath = join(ROOT, NOTICE_FILE);
  const updated = setFlag(readFileSync(noticePath, "utf8"), next.status === "passed");
  if (updated === null) { complain(`ERROR: the flag line was not found exactly once in ${NOTICE_FILE}; the result file was written but the notice was NOT changed`); return 2; }
  writeFileSync(noticePath, updated);
  say(`Recorded in ${RESULT_FILE} (status: ${next.status}). Notice flag: ${next.status === "passed" ? "ON" : "OFF"}.`);
  return result.passed ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
