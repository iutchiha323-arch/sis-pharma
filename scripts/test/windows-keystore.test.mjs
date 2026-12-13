// Tests for task 3.18.3 (the database key of the Windows app lives in Windows Credential Manager and never leaves Rust).
// They check the TEXT of the Rust files, the manifests, the workflow and the documents. They do NOT run Rust:
// the Rust tests (apps/windows/keystore/tests) run with `cargo test` in Codespaces (in-memory store) and on the Windows runner (real Credential Manager).
// Run: node --test scripts/test/windows-keystore.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { review } from "../cargo-licenses.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, "utf8");
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const manifest = read("apps/windows/keystore/Cargo.toml");
const lib = read("apps/windows/keystore/src/lib.rs");
const keySource = read("apps/windows/keystore/src/key_source.rs");
const store = read("apps/windows/keystore/src/store.rs");
const winStore = read("apps/windows/keystore/src/windows_store.rs");
const tests = read("apps/windows/keystore/tests/key_source.rs");
const winTests = read("apps/windows/keystore/tests/windows_store.rs");
const database = read("apps/windows/db/src/database.rs");
const errorRs = read("apps/windows/db/src/error.rs");
const main = read("apps/windows/app/src/main.rs");
const commands = read("apps/windows/app/src/commands.rs");
const wf = read(".github/workflows/windows-app.yml");

test("the key store is its own crate: two normal dependencies, keyring for Windows only and without default features", () => {
  assert.match(read("apps/windows/Cargo.toml"), /members = \["app", "db", "keystore"\]/);
  assert.match(manifest, /^name = "sis-windows-keystore"$/m);
  const deps = /\[dependencies\]\n([\s\S]*?)(\n\[|$)/.exec(manifest)?.[1] ?? "";
  const declared = deps.split("\n").filter((l) => /^[a-z_-]+ =/.test(l)).map((l) => l.split(" ")[0]);
  assert.deepEqual(declared, ["sis-windows-db", "getrandom"]);
  assert.match(manifest, /^getrandom = "0\.3"$/m);
  assert.match(manifest, /\[target\.'cfg\(windows\)'\.dependencies\]\nkeyring = \{ version = "3", default-features = false, features = \["windows-native"\] \}/);
  assert.equal((manifest.match(/keyring/g) ?? []).filter(Boolean).length >= 1, true);
  const before = manifest.slice(0, manifest.indexOf("[target.'cfg(windows)'.dependencies]"));
  assert.doesNotMatch(before.replace(/^\s*#.*$/gm, ""), /keyring/, "keyring is not a dependency on other systems");
  assert.doesNotMatch(manifest.replace(/^\s*#.*$/gm, ""), /tauri|rusqlite/i, "no Tauri and no second SQLite in the key store");
});

test("only the key store knows keyring; the app and the database layer never see a key store crate", () => {
  assert.doesNotMatch(read("apps/windows/app/Cargo.toml").replace(/^\s*#.*$/gm, ""), /keyring|getrandom/);
  assert.doesNotMatch(read("apps/windows/db/Cargo.toml").replace(/^\s*#.*$/gm, ""), /keyring|getrandom|keystore/);
  assert.match(read("apps/windows/app/Cargo.toml"), /^sis-windows-keystore = \{ path = "\.\.\/keystore" \}$/m);
  assert.doesNotMatch(noComments(commands), /keyring|keystore|credential/i, "no command touches the key store");
  assert.match(noComments(winStore), /use keyring::Entry;/);
  assert.match(noComments(lib), /#\[cfg\(windows\)\]\nmod windows_store;/);
});

test("no Rust file of the key store has unsafe code, printing, logging or a key literal", () => {
  for (const [name, text] of [["lib", lib], ["key_source", keySource], ["store", store], ["windows_store", winStore]]) {
    const code = noComments(text);
    assert.doesNotMatch(code, /\bunsafe\b/, name);
    assert.doesNotMatch(code, /println!|eprintln!|dbg!|print!|eprint!|log::|tracing::/, name);
    assert.doesNotMatch(code, /["'][0-9a-f]{64}["']/i, `${name}: no key literal`);
  }
  assert.match(lib, /#!\[forbid\(unsafe_code\)\]/);
  assert.doesNotMatch(noComments(store), /struct StoreError\s*[({]|format!/, "StoreError is a unit struct: it carries no text");
  assert.match(noComments(store), /pub struct StoreError;/);
  assert.doesNotMatch(noComments(winStore), /format!|to_string\(\)|Debug/, "nothing a store says is turned into text");
});

test("the database layer asks the key source with the real path, before anything is created, and the default keeps the old sources working", () => {
  const code = noComments(database);
  assert.match(code, /fn key_for\(&self, _database_file: &Path\) -> Result<String, DbError> \{\n\s+self\.key\(\)\n\s+\}/);
  assert.match(code, /let path = dir\.join\(DATABASE_FILE\);\n\s+let key = self\.key_source\.key_for\(&path\)\?;/);
  assert.ok(code.indexOf("key_for(&path)") < code.indexOf("create_dir_all(dir)"), "the key is asked for before the folder is created");
  assert.ok(code.indexOf("create_dir_all(dir)") < code.indexOf("open_encrypted(&path, &key)"));
  assert.equal((code.match(/std::fs::/g) ?? []).length, 1, "the database layer still has one file call");
  assert.match(errorRs, /KeyMissing,/);
  assert.match(errorRs, /KeyStoreFailed,/);
  assert.match(errorRs, /DbError::KeyMissing => "key_missing"/);
  assert.match(errorRs, /DbError::KeyStoreFailed => "key_store_failed"/);
});

test("a key is made in one place only, and only after the file check; every refusal comes before it", () => {
  const code = noComments(keySource);
  assert.equal((code.match(/self\.create_key\(\)/g) ?? []).length, 1, "create_key is called once");
  const forFn = code.slice(code.indexOf("fn key_for"));
  assert.ok(forFn.indexOf("self.read_key()?") < forFn.indexOf("database_may_have_data(database_file)"));
  assert.ok(forFn.indexOf("DbError::KeyMissing") < forFn.indexOf("self.create_key()"));
  const keyFn = code.slice(code.indexOf("fn key(&self)"), code.indexOf("fn key_for"));
  assert.doesNotMatch(keyFn, /create_key/, "key() without a file never makes a key");
  assert.match(code, /getrandom::fill\(buffer\)/);
  assert.match(code, /bytes\.iter\(\)\.all\(\|&b\| b == 0\)/, "an all-zero key is refused");
  assert.match(code, /Ok\(Some\(stored\)\) if stored == key => Ok\(key\)/, "the key is read back before it is used");
  assert.match(code, /Ok\(Some\(_\)\) => Err\(DbError::KeyInvalid\)/, "a bad stored value is refused, never replaced");
  assert.match(code, /error\.kind\(\) != std::io::ErrorKind::NotFound/, "a file that cannot be checked counts as a database");
  assert.match(code, /key\.len\(\) == 64/);
  const create = code.slice(code.indexOf("fn create_key"), code.indexOf("impl KeySource"));
  assert.equal((create.match(/\.write\(/g) ?? []).length, 1, "the store is written in one place");
  assert.doesNotMatch(code, /\.remove\(/, "the program never deletes its key");
});

test("the program uses the Windows key source, and every other system gets the 'not ready' source", () => {
  assert.match(noComments(main), /\.manage\(Database::new\(sis_windows_keystore::system_key_source\(\)\)\)/);
  assert.doesNotMatch(noComments(main), /KeyStoreNotReady/);
  const code = noComments(lib);
  assert.match(code, /#\[cfg\(windows\)\]\npub fn system_key_source\(\)/);
  assert.match(code, /#\[cfg\(not\(windows\)\)\]\npub fn system_key_source\(\) -> Box<dyn KeySource> \{\n\s+Box::new\(sis_windows_db::KeyStoreNotReady\)/);
  assert.match(code, /WindowsCredentialStore::new\(SERVICE, KEY_ACCOUNT\)/);
  assert.match(lib, /pub const SERVICE: &str = "SIS PHARMA";/);
  assert.match(lib, /pub const KEY_ACCOUNT: &str = "database-key-v1";/);
});

test("the Rust tests cover each rule of the task, and no test prints a key", () => {
  const names = [...tests.matchAll(/#\[test\]\nfn (\w+)\(\)/g)].map((m) => m[1]);
  assert.ok(names.length >= 18, `key source tests: ${names.length}`);
  for (const topic of ["new_key_is_64_lowercase_hex", "fixed_random", "same_key_comes_back", "two_installs", "without_a_file_path", "existing_database_without_its_key", "empty_file", "not_a_key", "cannot_be_read", "cannot_write", "read_back", "all_zero_random", "never_show_the_stored_value", "opens_with_the_made_key", "lost_key_leaves_the_database_untouched", "another_valid_key", "key_store_failed_through_open"]) {
    assert.ok(names.some((n) => n.includes(topic)), `a Rust test about: ${topic}`);
  }
  assert.match(tests, /sis_cipher_check::file_contains/, "the plain-text scan of 3.17 is reused");
  assert.match(tests, /assert_eq!\(std::fs::read\(&file\)\.unwrap\(\), before/, "the file of a lost key is compared byte for byte");
  assert.doesNotMatch(tests + winTests, /println!|eprintln!|dbg!/);
  assert.match(winTests, /^#!\[cfg\(windows\)\]$/m, "the real Credential Manager tests are Windows only");
  const winNames = [...winTests.matchAll(/#\[test\]\nfn (\w+)\(\)/g)].map((m) => m[1]);
  assert.ok(winNames.length >= 4, `windows store tests: ${winNames.length}`);
  assert.match(winTests, /impl Drop for Cleanup/, "the credential of a test is removed even if the test fails");
  assert.match(winTests, /SIS PHARMA test/, "tests never touch the credential of a real installation");
  const dbTests = read("apps/windows/db/tests/database.rs");
  assert.match(dbTests, /fn open_asks_the_key_source_with_the_real_database_path\(\)/);
});

test("the workflow runs the key store tests on the Windows runner after the database tests and before the build", () => {
  assert.match(wf, /cargo test --manifest-path apps\/windows\/Cargo\.toml -p sis-windows-keystore/);
  assert.ok(wf.indexOf("-p sis-windows-db") < wf.indexOf("-p sis-windows-keystore"));
  assert.ok(wf.indexOf("-p sis-windows-keystore") < wf.indexOf("cargo build --release"));
  assert.match(wf, /the key store tests failed on Windows/);
  assert.equal((wf.match(/runs-on: windows-latest/g) ?? []).length, 1);
  assert.match(wf, /A runner is not a customer PC/);
});

test("our new crate is not listed as a third-party package, and the license check still sees keyring and its friends", () => {
  const meta = { packages: [
    { name: "sis-windows-keystore", version: "0.0.1", license: null },
    { name: "keyring", version: "3.6.0", license: "MIT OR Apache-2.0" },
    { name: "byteorder", version: "1.5.0", license: "Unlicense OR MIT" },
    { name: "windows-sys", version: "0.59.0", license: "MIT OR Apache-2.0" },
    { name: "bad", version: "1.0.0", license: "GPL-3.0-only" },
  ] };
  const result = review(meta);
  assert.deepEqual(result.rows.map((r) => r.name), ["bad", "byteorder", "keyring", "windows-sys"]);
  assert.equal(result.problems.length, 1);
  assert.match(result.problems[0], /^bad /);
});

test("the documents say what 3.18.3 is, what it does not give, and claim no run that did not happen", () => {
  const doc = read("docs/windows/WINDOWS-APP.md");
  assert.match(doc, /^STATUS: 3\.18\.1, 3\.18\.2 and 3\.18\.3 are code complete\. NOT built on Windows yet\. NOT run on a real PC\./m);
  assert.match(doc, /\| 3\.18\.3 \| .*code complete/);
  assert.match(doc, /## What 3\.18\.3 contains/);
  assert.match(doc, /## Not verified in 3\.18\.3/);
  assert.match(doc, /No Rust compiler was available in the session that wrote 3\.18\.3/);
  assert.match(doc, /another program running as the same Windows user/);
  assert.match(doc, /The key is NOT backed up/);
  assert.match(doc, /`key_missing`/);
  assert.match(doc, /no `zeroize` crate/i);
  assert.doesNotMatch(doc, /database (is|are) encrypted on Windows|works on Windows 1[01]|key is safe/i);
  assert.match(read("docs/ARCHITECTURE.md"), /- 3\.18\.3: crate `apps\/windows\/keystore`/);
  assert.match(read("docs/security/SECRETS-INVENTORY.md"), /## 11\. /);
  assert.match(read("docs/security/SECRETS-INVENTORY.md"), /Windows Credential Manager/);
});

test("3.18.3 added no npm dependency: the only Tauri one is the reviewed @tauri-apps/api of task 3.18.4.1, and there is no keyring or credential package", () => {
  const deps = Object.keys(JSON.parse(read("apps/mobile/package.json")).dependencies);
  assert.deepEqual(deps.filter((d) => /keyring|credential|tauri/i.test(d)), ["@tauri-apps/api"]);
});
