// Tests for task 3.18.4.2 (the session token, the audit key and the audit checkpoints of the Windows app live in Windows Credential Manager,
// behind three Rust commands; the database key is not reachable through them).
// They check the TEXT of the Rust files, the TypeScript file, the manifests and the documents. They do NOT run Rust: the Rust tests
// (apps/windows/keystore/tests/secrets.rs, windows_secrets.rs) run with `cargo test`.
// Run: node --test scripts/test/windows-secrets.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, "utf8");
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const lib = read("apps/windows/keystore/src/lib.rs");
const secrets = read("apps/windows/keystore/src/secrets.rs");
const named = read("apps/windows/keystore/src/named_store.rs");
const winNamed = read("apps/windows/keystore/src/windows_named_store.rs");
const api = read("apps/windows/app/src/secret_api.rs");
const main = read("apps/windows/app/src/main.rs");
const commands = read("apps/windows/app/src/commands.rs");
const ts = read("packages/db/src/windows-secrets.ts");
const bridge = read("apps/mobile/src/windows-invoke.ts");
const rustTests = read("apps/windows/keystore/tests/secrets.rs");
const winTests = read("apps/windows/keystore/tests/windows_secrets.rs");
const SECRET_COMMANDS = ["secret_get", "secret_set", "secret_delete"];

test("the three commands are in their own file, registered in main.rs, and the five database commands did not change", () => {
  const code = noComments(api);
  const found = [...code.matchAll(/#\[tauri::command\(async\)\]\s*pub fn (\w+)\(([^)]*)\)/g)];
  assert.deepEqual(found.map((m) => m[1]), SECRET_COMMANDS);
  assert.equal((code.match(/#\[tauri::command/g) ?? []).length, 3);
  const handler = /generate_handler!\[([\s\S]*?)\]/.exec(noComments(main))?.[1] ?? "";
  assert.deepEqual([...handler.matchAll(/(\w+)::(\w+)/g)].map((m) => `${m[1]}::${m[2]}`), [
    "commands::db_open", "commands::db_exec", "commands::db_query", "commands::db_run", "commands::db_close",
    "secret_api::secret_get", "secret_api::secret_set", "secret_api::secret_delete",
  ]);
  assert.match(noComments(main), /mod secret_api;/);
  assert.match(noComments(main), /\.manage\(sis_windows_keystore::system_secret_vault\(\)\)/);
  assert.equal((noComments(commands).match(/#\[tauri::command/g) ?? []).length, 5, "commands.rs still has exactly the five database commands");
  assert.doesNotMatch(noComments(commands), /secret|vault|credential|keystore/i, "no database command touches the secret store");
});

test("the commands take a name and a value only: no key, no path, and they call nothing but the vault", () => {
  const code = noComments(api);
  const found = [...code.matchAll(/pub fn (\w+)\(([^)]*)\)/g)];
  assert.equal(found.length, 3);
  const names = Object.fromEntries(found.map((m) => [m[1], [...m[2].matchAll(/(\w+):\s/g)].map((p) => p[1])]));
  assert.deepEqual(names, { secret_get: ["name", "vault"], secret_set: ["name", "value", "vault"], secret_delete: ["name", "vault"] });
  assert.match(code, /vault\.get\(&name\)/);
  assert.match(code, /vault\.set\(&name, &value\)/);
  assert.match(code, /vault\.delete\(&name\)/);
  assert.doesNotMatch(code, /Database|database|keyring|Entry|std::fs|path|println!|eprintln!|dbg!|\bunsafe\b/);
  assert.match(code, /code: &'static str,/);
  assert.match(code, /SecretCommandError \{ code: error\.code\(\), message: error\.message\(\) \}/);
});

test("the vault allows exactly three name shapes, refuses dbkey names with not_allowed, and checks value formats", () => {
  const code = noComments(secrets);
  assert.match(code, /name == "sis\.session"/);
  assert.match(code, /name\.starts_with\("dbkey\."\)\s*\{\s*return Err\(SecretError::NotAllowed\);/);
  assert.match(code, /strip_prefix\("auditkey\."\)/);
  assert.match(code, /strip_prefix\("auditcp\."\)/);
  assert.match(code, /rsplit_once\('\.'\)/, "the pharmacy id has no dot, so the last dot is the split");
  assert.ok(code.indexOf('starts_with("dbkey.")') < code.indexOf('strip_prefix("auditkey.")'), "a database key name is refused first");
  assert.match(code, /\(1\.\.=90\)\.contains\(&text\.len\(\)\)/);
  assert.match(code, /\(1\.\.=64\)\.contains\(&text\.len\(\)\)/);
  assert.match(code, /MAX_SAFE_SEQ: u64 = 9_007_199_254_740_991/);
  assert.match(code, /value\.len\(\) == 43/);
  assert.match(code, /fn is_replaceable\(kind: SecretKind\) -> bool \{\s*matches!\(kind, SecretKind::SessionToken \| SecretKind::AuditCheckpoint\)/);
  const set = code.slice(code.indexOf("pub fn set"), code.indexOf("pub fn delete"));
  assert.ok(set.indexOf("is_valid_value(kind, value)") < set.indexOf("self.store.read"), "the value is checked before the store is touched");
  assert.ok(set.indexOf("is_replaceable(kind)") < set.indexOf("self.store.write"), "the audit key is looked up before it is written");
  assert.match(set, /AlreadyExists/);
  assert.match(set, /ReadbackMismatch/);
  assert.match(code, /pub fn delete[\s\S]*?if !is_replaceable\(kind\) \{\s*return Err\(SecretError::NotAllowed\);/);
  assert.equal((code.match(/self\.store\.write\(/g) ?? []).length, 1, "the store is written in one place");
});

test("the TypeScript side has the same names, formats and codes as the Rust side", () => {
  const rs = noComments(secrets);
  const rustCodes = [...rs.matchAll(/SecretError::\w+ => "(\w+)"/g)].map((m) => m[1]);
  const list = /WINDOWS_SECRET_RUST_CODES = \[([\s\S]*?)\] as const/.exec(noComments(ts))?.[1] ?? "";
  const tsCodes = [...list.matchAll(/"(\w+)"/g)].map((m) => m[1]);
  assert.equal(rustCodes.length, 6);
  assert.deepEqual([...tsCodes].sort(), [...rustCodes].sort());
  const named = /WINDOWS_SECRET_COMMANDS = Object\.freeze\(\{([^}]*)\}/.exec(noComments(ts))?.[1] ?? "";
  assert.deepEqual([...named.matchAll(/"(\w+)"/g)].map((m) => m[1]), SECRET_COMMANDS);
  const code = noComments(ts);
  assert.match(code, /isDatabaseKeyName\(name\)\) throw new WindowsSecretError\("not_allowed"\)/);
  assert.match(code, /!isPageSecretName\(name\)\) throw new WindowsSecretError\("invalid_name"\)/);
  assert.doesNotMatch(code, /dbkey|auditkey|auditcp|sis\.session/, "the names are built in secret-vault.ts only (secret-leak-scan A2)");
  const vault = noComments(read("packages/db/src/secret-vault.ts"));
  assert.match(vault, /PAGE_NAME_FORMAT = new RegExp\(`\^\(\?:auditkey/);
  assert.match(vault, /DB_KEY_NAME_FORMAT = new RegExp\(`\^dbkey/);
  assert.doesNotMatch(code, /call\(\w+\.\w+, \{[^}]*(?:key|path|file)\b/i);
});

test("the TypeScript file is pure: Tauri is passed in, nothing is printed, stored or imported besides the vault and the invoke type", () => {
  const code = noComments(ts);
  assert.doesNotMatch(code, /@tauri-apps|window\.|globalThis|document\.|localStorage|sessionStorage|indexedDB|console\.|print|log\(|cause/);
  const imports = [...code.matchAll(/^import .*? from "(.*?)";/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["./secret-vault.ts", "./windows-driver.ts"]);
  assert.match(read("packages/db/src/index.ts"), /export \* from "\.\/windows-secrets\.ts";/);
  assert.doesNotMatch(noComments(read("packages/db/src/windows-driver.ts")), /secret_|WINDOWS_SECRET/, "the database driver did not learn the secret commands");
});

test("only windows-invoke.ts hands Tauri to the secret store; since 3.18.4.4 exactly secret-store.web.ts and windows-storage.ts use the vault", () => {
  assert.match(noComments(bridge), /export const windowsVault: SecretVault = createWindowsVault\(windowsInvoke\);/);
  assert.match(noComments(bridge), /import \{ invoke \} from "@tauri-apps\/api\/core";/);
  const walk = (dir) => readdirSync(`${ROOT}${dir}`, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.(ts|tsx)$/.test(e.name))
    .map((e) => `${e.parentPath.replace(ROOT, "").replace(/\\/g, "/")}/${e.name}`)
    .filter((f) => !/node_modules|\/dist\//.test(f));
  const users = walk("apps/mobile").filter((f) => f !== "apps/mobile/src/windows-invoke.ts" && /windowsVault|createWindowsVault|createWindowsSecretStore/.test(noComments(read(f))));
  assert.deepEqual(users.sort(), ["apps/mobile/src/secret-store.web.ts", "apps/mobile/src/windows-storage.ts"]);
});

test("the Windows store is its own file, compiled on Windows only, with its own account prefix that is not the database key's", () => {
  assert.match(noComments(lib), /#\[cfg\(windows\)\]\nmod windows_named_store;/);
  assert.match(noComments(lib), /#\[cfg\(windows\)\]\npub fn system_secret_vault\(\) -> SecretVault \{\n\s+SecretVault::new\(Box::new\(WindowsNamedStore::new\(SERVICE\)\)\)/);
  assert.match(noComments(lib), /#\[cfg\(not\(windows\)\)\]\npub fn system_secret_vault\(\) -> SecretVault \{\n\s+SecretVault::new\(Box::new\(NoNamedStore\)\)/);
  assert.match(noComments(winNamed), /use keyring::Entry;/);
  assert.match(noComments(named), /SECRET_ACCOUNT_PREFIX: &str = "secret-v1\.";/);
  assert.notEqual("secret-v1.", "database-key-v1");
  assert.match(lib, /pub const KEY_ACCOUNT: &str = "database-key-v1";/, "the account of the database key did not change");
  assert.match(noComments(winNamed), /Entry::new\(&self\.service, &credential_account\(name\)\)/);
  assert.doesNotMatch(noComments(winNamed), /KEY_ACCOUNT|database-key/);
  const manifest = read("apps/windows/keystore/Cargo.toml");
  const deps = /\[dependencies\]\n([\s\S]*?)(\n\[|$)/.exec(manifest)?.[1] ?? "";
  assert.deepEqual(deps.split("\n").filter((l) => /^[a-z_-]+ =/.test(l)).map((l) => l.split(" ")[0]), ["sis-windows-db", "getrandom"], "no new crate");
  assert.doesNotMatch(read("apps/windows/app/Cargo.toml").replace(/^\s*#.*$/gm, ""), /keyring/, "the app crate still never sees the Credential Manager crate");
});

test("no Rust file of this task has unsafe code, printing, logging, or a value literal; errors carry no text from the store", () => {
  for (const [name, text] of [["secrets", secrets], ["named_store", named], ["windows_named_store", winNamed], ["secret_api", api]]) {
    const code = noComments(text);
    assert.doesNotMatch(code, /\bunsafe\b/, name);
    assert.doesNotMatch(code, /println!|eprintln!|dbg!|print!|eprint!|log::|tracing::/, name);
    assert.doesNotMatch(code, /["'][0-9a-f]{64}["']/i, `${name}: no key literal`);
  }
  assert.match(noComments(lib), /#!\[forbid\(unsafe_code\)\]/);
  assert.doesNotMatch(noComments(winNamed), /Debug|format!|\{:\?\}/, "nothing a store says is turned into text");
  assert.doesNotMatch(noComments(winNamed), /Err\((?!_\)|keyring::Error::NoEntry\)|StoreError\))/, "every error of the Windows store is dropped: `Err(_)`, or the one known `keyring::Error::NoEntry`");
  assert.match(noComments(secrets), /format!\("secret store error: \{\}", self\.code\(\)\)/, "the only text is fixed");
});

test("the Rust tests cover each rule of the task, and no test prints a value", () => {
  const names = [...rustTests.matchAll(/#\[test\]\nfn (\w+)\(\)/g)].map((m) => m[1]);
  assert.ok(names.length >= 24, `secret tests: ${names.length}`);
  for (const topic of ["session_token_is_written", "replaced_by_the_next_sign_in", "deleted_and_deleting_nothing", "wrong_format_is_refused_before_the_store", "written_once", "never_replaced_by_another", "damaged_stored_audit_key", "never_deleted", "64_lowercase_hex", "two_writers", "checkpoint_is_written_replaced", "seq_colon_hmac", "split_at_the_last_dot", "database_key_can_never_be_named", "credential_of_the_database_key", "bad_names_are_refused", "longest_allowed_names", "own_value_format", "damaged_stored_token", "cannot_be_read", "cannot_write", "cannot_remove", "readback_mismatch", "refuses_everything", "fixed_codes"]) {
    assert.ok(names.some((n) => n.includes(topic)), `a Rust test about: ${topic}`);
  }
  assert.doesNotMatch(rustTests.replace(/\/\/.*$/gm, ""), /println!|eprintln!|dbg!/);
  const winNames = [...winTests.matchAll(/#\[test\]\nfn (\w+)\(\)/g)].map((m) => m[1]);
  assert.ok(winNames.length >= 7, `Windows tests: ${winNames.length}`);
  assert.match(winTests, /#!\[cfg\(windows\)\]/);
  assert.match(winTests, /fn service\(name: &str\) -> String \{\n\s+format!\("SIS PHARMA test \{\}-\{\}", std::process::id\(\), name\)/, "own service name: never a real installation's credentials");
  assert.match(winTests, /impl Drop for Cleanup/);
  assert.doesNotMatch(winTests.replace(/\/\/.*$/gm, ""), /println!|eprintln!|dbg!/);
});

test("the workflow already runs every test of the key store crate on Windows, so the new Windows tests run there too", () => {
  const wf = read(".github/workflows/windows-app.yml");
  assert.match(wf, /cargo test --manifest-path apps\/windows\/Cargo\.toml -p sis-windows-keystore/);
});

test("the documents say what was decided, what is not verified, and that the database key is not here", () => {
  const inventory = read("docs/security/SECRETS-INVENTORY.md");
  assert.match(inventory, /## 12\./);
  const section = inventory.slice(inventory.indexOf("## 12."));
  for (const word of ["Credential Manager", "sis.session", "auditkey", "auditcp", "secret_get", "not_allowed", "secret-v1", "3.18.4.4"]) assert.ok(section.includes(word), word);
  const app = read("docs/windows/WINDOWS-APP.md");
  assert.match(app, /3\.18\.4\.2/);
  assert.match(app, /## What 3\.18\.4\.2 contains/);
  assert.match(app, /## Not verified in 3\.18\.4\.2/);
});
