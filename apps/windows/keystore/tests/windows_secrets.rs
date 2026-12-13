// Task 3.18.4.2. The named secrets in the REAL Windows Credential Manager. Compiled and run on Windows only (the workflow `Windows app` runs
// `cargo test -p sis-windows-keystore` on a Windows runner). Each test uses its own service name, so it never touches the credentials of a real
// installation, and it removes what it made even if it fails. No test prints a value. If the runner refuses to store anything, these tests fail
// and say which step: that is a real finding.
#![cfg(windows)]
use sis_windows_keystore::{credential_account, NamedSecretStore, SecretError, SecretVault, WindowsNamedStore};

const KEY_A: &str = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20";
const KEY_B: &str = "f1e2d3c4b5a69788796a5b4c3d2e1f00ffeeddccbbaa99887766554433221100";
const TOKEN_A: &str = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";
const TOKEN_B: &str = "zYxWvUtSrQpOnMlKjIhGfEdCbA9876543210-_zYxWv";
const HMAC: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const SESSION: &str = "sis.session";
const AUDIT_KEY: &str = "auditkey.sis-pharma.db";
const CHECKPOINT: &str = "auditcp.sis-pharma.db.pharmacy-1";
const NAMES: [&str; 3] = [SESSION, AUDIT_KEY, CHECKPOINT];

fn service(name: &str) -> String {
    format!("SIS PHARMA test {}-{}", std::process::id(), name)
}

fn vault(service: &str) -> SecretVault {
    SecretVault::new(Box::new(WindowsNamedStore::new(service)))
}

struct Cleanup(String);

impl Drop for Cleanup {
    fn drop(&mut self) {
        let store = WindowsNamedStore::new(&self.0);
        for name in NAMES {
            let _ = store.remove(name);
        }
    }
}

#[test]
fn credential_manager_stores_reads_replaces_and_removes_a_named_value() {
    let name = service("named-roundtrip");
    let _cleanup = Cleanup(name.clone());
    let store = WindowsNamedStore::new(&name);
    assert_eq!(store.read(SESSION), Ok(None), "nothing stored yet");
    store.write(SESSION, "first").expect("write");
    assert_eq!(store.read(SESSION), Ok(Some("first".to_string())));
    store.write(SESSION, "second").expect("replace");
    assert_eq!(store.read(SESSION), Ok(Some("second".to_string())));
    store.remove(SESSION).expect("remove");
    assert_eq!(store.read(SESSION), Ok(None));
    store.remove(SESSION).expect("removing nothing is not an error");
}

#[test]
fn two_names_are_two_credentials() {
    let name = service("two-names");
    let _cleanup = Cleanup(name.clone());
    let store = WindowsNamedStore::new(&name);
    store.write(SESSION, "one").expect("write one");
    store.write(AUDIT_KEY, "two").expect("write two");
    assert_eq!(store.read(SESSION), Ok(Some("one".to_string())));
    assert_eq!(store.read(AUDIT_KEY), Ok(Some("two".to_string())));
    store.remove(SESSION).expect("remove one");
    assert_eq!(store.read(AUDIT_KEY), Ok(Some("two".to_string())), "removing one name leaves the other");
}

#[test]
fn the_longest_names_fit_in_a_credential() {
    let name = service("longest");
    let _cleanup = Cleanup(name.clone());
    let store = WindowsNamedStore::new(&name);
    let longest = format!("auditcp.{}.{}", "a".repeat(90), "b".repeat(64));
    let result = store.write(&longest, "value");
    let readable = store.read(&longest);
    let _ = store.remove(&longest);
    assert_eq!(result, Ok(()), "Windows refused a name of the longest allowed shape (account {})", credential_account(&longest).len());
    assert_eq!(readable, Ok(Some("value".to_string())));
}

#[test]
fn the_vault_keeps_the_session_token_and_a_new_vault_sees_it_after_a_restart() {
    let name = service("vault-session");
    let _cleanup = Cleanup(name.clone());
    vault(&name).set(SESSION, TOKEN_A).expect("write");
    assert_eq!(vault(&name).get(SESSION), Ok(Some(TOKEN_A.to_string())), "a new handle, as after a restart");
    vault(&name).set(SESSION, TOKEN_B).expect("replace");
    assert_eq!(vault(&name).get(SESSION), Ok(Some(TOKEN_B.to_string())));
    vault(&name).delete(SESSION).expect("delete");
    assert_eq!(vault(&name).get(SESSION), Ok(None));
}

#[test]
fn the_vault_keeps_an_audit_key_once_and_never_deletes_it() {
    let name = service("vault-audit-key");
    let _cleanup = Cleanup(name.clone());
    vault(&name).set(AUDIT_KEY, KEY_A).expect("write");
    assert_eq!(vault(&name).set(AUDIT_KEY, KEY_A), Ok(()));
    assert_eq!(vault(&name).set(AUDIT_KEY, KEY_B), Err(SecretError::AlreadyExists));
    assert_eq!(vault(&name).delete(AUDIT_KEY), Err(SecretError::NotAllowed));
    assert_eq!(vault(&name).get(AUDIT_KEY), Ok(Some(KEY_A.to_string())));
}

#[test]
fn the_vault_keeps_a_checkpoint_and_replaces_it() {
    let name = service("vault-checkpoint");
    let _cleanup = Cleanup(name.clone());
    let first = format!("1:{HMAC}");
    let second = format!("2:{HMAC}");
    vault(&name).set(CHECKPOINT, &first).expect("write");
    vault(&name).set(CHECKPOINT, &second).expect("replace");
    assert_eq!(vault(&name).get(CHECKPOINT), Ok(Some(second)));
    vault(&name).delete(CHECKPOINT).expect("delete");
    assert_eq!(vault(&name).get(CHECKPOINT), Ok(None));
}

#[test]
fn the_vault_cannot_reach_the_database_key_credential() {
    // The database key is the credential `SIS PHARMA` / `database-key-v1` (task 3.18.3). No name the page may use maps to that account.
    let name = service("vault-no-db-key");
    let _cleanup = Cleanup(name.clone());
    let vault = vault(&name);
    assert_eq!(vault.get("dbkey.sis-pharma.db"), Err(SecretError::NotAllowed));
    assert_eq!(vault.set("dbkey.sis-pharma.db", KEY_A), Err(SecretError::NotAllowed));
    assert_eq!(vault.get("database-key-v1"), Err(SecretError::InvalidName));
    assert_eq!(vault.set("database-key-v1", KEY_A), Err(SecretError::InvalidName));
    for allowed in NAMES {
        assert_ne!(credential_account(allowed), "database-key-v1");
    }
}
