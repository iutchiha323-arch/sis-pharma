// Tests for task 3.18.2 (Rust commands for the SQLCipher database of the Windows app).
// They check the TEXT of the Rust files, the manifests, the workflow and the documents. They do NOT run Rust:
// the Rust tests (apps/windows/db/tests) run with `cargo test` in Codespaces and on the Windows runner of the workflow `Windows app`.
// Run: node --test scripts/test/windows-db.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, "utf8");
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const lib = read("apps/windows/db/src/lib.rs");
const database = read("apps/windows/db/src/database.rs");
const guard = read("apps/windows/db/src/guard.rs");
const errorRs = read("apps/windows/db/src/error.rs");
const value = read("apps/windows/db/src/value.rs");
const commands = read("apps/windows/app/src/commands.rs");
const main = read("apps/windows/app/src/main.rs");
const dbTests = read("apps/windows/db/tests/database.rs");
const guardTests = read("apps/windows/db/tests/guard.rs");
const wf = read(".github/workflows/windows-app.yml");
const NAMES = ["db_open", "db_exec", "db_query", "db_run", "db_close"];

test("the database layer is its own crate with three dependencies, and it shares ONE copy of SQLCipher with cipher-check", () => {
  const ws = read("apps/windows/Cargo.toml");
  assert.match(ws, /members = \["app", "db", "keystore"\]/);
  const m = read("apps/windows/db/Cargo.toml");
  assert.match(m, /^name = "sis-windows-db"$/m);
  assert.match(m, /^sis-cipher-check = \{ path = "\.\.\/\.\.\/windows-spike\/cipher-check" \}$/m);
  const line = (text) => /^rusqlite = .*$/m.exec(text)?.[0];
  assert.ok(line(m), "rusqlite is declared");
  assert.equal(line(m), line(read("apps/windows-spike/cipher-check/Cargo.toml")), "the same rusqlite line, so Cargo builds one copy");
  assert.match(m, /bundled-sqlcipher-vendored-openssl/);
  assert.match(m, /^serde_json = "1"$/m);
  const deps = /\[dependencies\]\n([\s\S]*?)(\n\[|$)/.exec(m)?.[1] ?? "";
  const declared = deps.split("\n").filter((l) => /^[a-z_-]+ =/.test(l)).map((l) => l.split(" ")[0]);
  assert.deepEqual(declared, ["sis-cipher-check", "rusqlite", "serde_json"]);
  assert.doesNotMatch(read("apps/windows/app/Cargo.toml"), /rusqlite|"bundled"/, "the app has no SQLite of its own");
  assert.doesNotMatch(m.replace(/^\s*#.*$/gm, ""), /tauri/i, "the database layer has no Tauri code, so its tests run anywhere");
});

test("the database layer opens only through the SQLCipher code of 3.17 and has no second way to open a file", () => {
  const code = noComments(database);
  assert.match(code, /use sis_cipher_check::\{cipher_version, open_encrypted, CipherError\};/);
  assert.match(code, /open_encrypted\(&path, &key\)/);
  assert.doesNotMatch(code, /Connection::open|open_with_flags|open_in_memory/, "no connection is opened except through open_encrypted");
  assert.doesNotMatch(code, /PRAGMA\s+key/i, "the key is applied by open_encrypted only");
  assert.match(code, /pub const DATABASE_FILE: &str = "sis-pharma\.db";/);
  assert.match(code, /dir\.join\(DATABASE_FILE\)/);
  assert.match(code, /Mutex<Option<Connection>>/, "one connection behind one lock");
  assert.match(code, /check_sql\(sql\)\?;/g);
  assert.equal((code.match(/check_sql\(sql\)\?;/g) ?? []).length, 3, "exec, query and run all check the statement first");
});

test("no Rust file of the task has unsafe code, printing, a key literal or a file access outside open", () => {
  for (const [name, text] of [["lib", lib], ["database", database], ["guard", guard], ["error", errorRs], ["value", value], ["commands", commands], ["main", main]]) {
    const code = noComments(text);
    assert.doesNotMatch(code, /\bunsafe\b/, name);
    assert.doesNotMatch(code, /println!|eprintln!|dbg!|print!|eprint!|log::|tracing::/, name);
    assert.doesNotMatch(code, /["'][0-9a-f]{64}["']/i, `${name}: no key literal`);
    if (name !== "database") assert.doesNotMatch(code, /std::fs|File::/, `${name}: only open() creates the folder`);
  }
  assert.match(lib, /#!\[forbid\(unsafe_code\)\]/);
  assert.equal((noComments(database).match(/std::fs::/g) ?? []).length, 1, "the only file call is create_dir_all in open");
  assert.match(noComments(database), /std::fs::create_dir_all\(dir\)/);
});

test("exactly five commands, all registered, none takes a key or a path, none returns one", () => {
  const code = noComments(commands);
  const found = [...code.matchAll(/#\[tauri::command\(async\)\]\s*pub fn (\w+)\(([^)]*)\)/g)];
  assert.deepEqual(found.map((m) => m[1]), NAMES);
  assert.equal((code.match(/#\[tauri::command/g) ?? []).length, 5);
  for (const [, name, params] of found) {
    const argNames = params.split(",").map((p) => p.trim().split(":")[0].trim()).filter(Boolean);
    for (const arg of argNames) assert.doesNotMatch(arg, /key|path|file|dir|folder|secret|password/i, `${name}(${arg})`);
  }
  assert.doesNotMatch(code, /key|secret|password/i, "no command mentions a key");
  assert.match(code, /app\.path\(\)\.app_data_dir\(\)/, "the folder is chosen by Rust");
  const handler = /generate_handler!\[([\s\S]*?)\]/.exec(noComments(main))?.[1] ?? "";
  assert.deepEqual([...handler.matchAll(/commands::(\w+)/g)].map((m) => m[1]), NAMES);
  assert.match(noComments(main), /\.manage\(Database::new\(sis_windows_keystore::system_key_source\(\)\)\)/, "since 3.18.3 the key source is the Windows key store (the 3.18.3 rules are in windows-keystore.test.mjs)");
  assert.match(noComments(main), /RunEvent::Exit/);
});

test("the guard refuses the key, the cipher settings, ATTACH, VACUUM INTO, extensions and NUL, and reads words rather than raw text", () => {
  const code = noComments(guard);
  for (const word of ["attach", "load_extension", "sqlcipher_export", "vacuum", "into", "pragma", "key", "rekey", "hexkey", "kdf_iter", "cipher"]) assert.ok(code.includes(`"${word}"`) || code.includes(`starts_with("${word}")`), word);
  assert.match(code, /sql\.contains\('\\0'\)/);
  assert.match(code, /name == "cipher_version"/, "the read-only version stays allowed");
  assert.match(code, /QUOTED/, "a quoted PRAGMA name is read as the name it is");
  assert.match(guardTests, /PRAGMA 'key'/);
  assert.match(guardTests, /PRAGMA \[key\]/);
  assert.match(guardTests, /VACUUM INTO/);
});

test("nothing the app really runs through the storage layer is refused by the guard (the Windows page will send the same SQL)", () => {
  const dir = `${ROOT}packages/db/src/`;
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && f !== "encryption.ts");
  assert.ok(files.length > 10);
  for (const f of files) {
    const text = read(`packages/db/src/${f}`).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(text, /\battach\s+(database\s+)?['"`]/i, `${f}: ATTACH`);
    assert.doesNotMatch(text, /load_extension|sqlcipher_export/i, f);
    assert.doesNotMatch(text, /vacuum\s+[^;'"`]*\binto\b/i, `${f}: VACUUM INTO`);
    assert.doesNotMatch(text, /pragma\s+(\w+\s*\.\s*)?(key|rekey|hexkey|kdf_iter|cipher_(?!version))/i, `${f}: key or cipher pragma`);
  }
  assert.match(read("packages/db/src/encryption.ts"), /PRAGMA key/, "only the Android path applies a key from TypeScript; on Windows Rust applies it inside open");
});

test("the Rust tests cover each rule of the task", () => {
  const names = [...dbTests.matchAll(/#\[test\]\nfn (\w+)\(\)/g)].map((m) => m[1]);
  assert.ok(names.length >= 20, `database tests: ${names.length}`);
  assert.ok([...guardTests.matchAll(/#\[test\]/g)].length >= 4);
  for (const topic of ["cipher_is_in_this_build", "data_is_kept_after_close", "no_readable_text", "wrong_key", "without_a_key_store", "malformed_keys", "second_open", "not_open", "arabic", "forbidden_statements", "looks_like_sql", "parameters_that_are_not", "wrong_number_of_parameters", "a_blob", "unique_violation", "trigger", "syntax_error", "begin_commit", "several_threads", "pragmas"]) {
    assert.ok(names.some((n) => n.includes(topic)), `a Rust test about: ${topic}`);
  }
  assert.doesNotMatch(dbTests, /println!\([^)]*key/i, "a test never prints a key");
  assert.match(dbTests, /sis_cipher_check::file_contains/, "the plain-text scan of 3.17 is reused");
});

test("the error codes are stable words, the encryption ones equal the TypeScript ones, and Busy reads like SQLite for toStorageError", () => {
  for (const code of ["not_open", "already_open", "key_store_not_ready", "key_invalid", "cipher_unavailable", "wrong_key", "open_failed", "forbidden_statement", "invalid_parameter", "unsupported_value", "duplicate_column", "busy", "sql", "internal"]) assert.ok(errorRs.includes(`"${code}"`), code);
  const ts = read("packages/db/src/encryption.ts");
  for (const code of ["cipher_unavailable", "key_invalid", "wrong_key"]) assert.ok(ts.includes(`"${code}"`) && errorRs.includes(`"${code}"`), code);
  assert.match(errorRs, /"database is locked"/);
  assert.match(read("packages/db/src/errors.ts"), /database is \(locked\|busy\)/);
  assert.match(database, /text\.chars\(\)\.take\(300\)/, "SQLite's text is cut to 300 characters");
});

test("integers beyond 2^53 - 1, blobs and duplicate column names are refused, not changed", () => {
  assert.match(value, /9_007_199_254_740_991/);
  assert.match(value, /ValueRef::Blob\(_\) => Err\(DbError::UnsupportedValue\)/);
  assert.match(database, /DbError::DuplicateColumn/);
  assert.match(value, /number\.is_u64\(\)/);
});

test("the workflow runs the database tests on the Windows runner before it builds the program", () => {
  assert.match(wf, /cargo test --manifest-path apps\/windows\/Cargo\.toml -p sis-windows-db/);
  assert.ok(wf.indexOf("-p sis-windows-db") < wf.indexOf("cargo build --release"));
  assert.equal((wf.match(/runs-on: windows-latest/g) ?? []).length, 1);
  assert.match(wf, /\$LASTEXITCODE -ne 0\) \{ throw/);
});

test("the documents say what 3.18.2 is and claim no run that did not happen", () => {
  const doc = read("docs/windows/WINDOWS-APP.md");
  assert.match(doc, /\| 3\.18\.2 \| .*code complete/);
  assert.match(doc, /## What 3\.18\.2 contains/);
  assert.match(doc, /Not verified/i);
  assert.match(doc, /No Rust compiler was available in the session that wrote 3\.18\.2/);
  assert.doesNotMatch(doc, /(tests|database) (passed|pass) on Windows|works on Windows 1[01]|is encrypted on Windows/i);
  const arch = read("docs/ARCHITECTURE.md");
  assert.match(arch, /- 3\.18\.2: /);
  assert.match(arch, /scripts\/test\/windows-db\.test\.mjs/);
});
