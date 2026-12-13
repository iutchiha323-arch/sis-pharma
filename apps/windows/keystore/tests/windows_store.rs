// Task 3.18.3. The real Windows Credential Manager. Compiled and run on Windows only (the workflow `Windows app` runs it on a Windows runner).
// Each test uses its own credential name, so it never touches the credential of a real installation, and it removes the credential even if it fails.
// No test prints a key. If the runner's Credential Manager refuses to store anything, these tests fail and say which step: that is a real finding.
#![cfg(windows)]
mod common;

use common::scratch;
use serde_json::json;
use sis_windows_db::{Database, DbError, DATABASE_FILE};
use sis_windows_keystore::{CredentialKeySource, SecretStore, WindowsCredentialStore};

const ACCOUNT: &str = "database-key-test";

fn service(name: &str) -> String {
    format!("SIS PHARMA test {}-{}", std::process::id(), name)
}

fn store(service: &str) -> WindowsCredentialStore {
    WindowsCredentialStore::new(service, ACCOUNT).expect("credential handle")
}

struct Cleanup(String);

impl Drop for Cleanup {
    fn drop(&mut self) {
        if let Ok(store) = WindowsCredentialStore::new(&self.0, ACCOUNT) {
            let _ = store.remove();
        }
    }
}

#[test]
fn credential_manager_stores_reads_replaces_and_removes_a_value() {
    let name = service("roundtrip");
    let _cleanup = Cleanup(name.clone());
    let credential = store(&name);
    assert_eq!(credential.read(), Ok(None), "nothing stored yet");
    credential.write("first").expect("write");
    assert_eq!(credential.read(), Ok(Some("first".to_string())));
    credential.write("second").expect("replace");
    assert_eq!(credential.read(), Ok(Some("second".to_string())));
    credential.remove().expect("remove");
    assert_eq!(credential.read(), Ok(None));
    credential.remove().expect("removing nothing is not an error");
}

#[test]
fn a_new_handle_to_the_same_credential_sees_the_value() {
    let name = service("two-handles");
    let _cleanup = Cleanup(name.clone());
    store(&name).write("kept").expect("write");
    assert_eq!(store(&name).read(), Ok(Some("kept".to_string())));
}

#[test]
fn the_database_key_is_made_in_credential_manager_and_opens_the_same_database_after_a_restart() {
    let name = service("database");
    let _cleanup = Cleanup(name.clone());
    let dir = scratch("windows-database");
    let first = Database::new(Box::new(CredentialKeySource::new(Box::new(store(&name)))));
    first.open(&dir).expect("first open makes the key");
    first.exec("CREATE TABLE notes (id TEXT PRIMARY KEY, note TEXT NOT NULL)").unwrap();
    first.run("INSERT INTO notes (id, note) VALUES (?1, ?2)", &[json!("n1"), json!("kept")]).unwrap();
    first.close().unwrap();
    // A new key source and a new handle, as after a restart of the program.
    let second = Database::new(Box::new(CredentialKeySource::new(Box::new(store(&name)))));
    second.open(&dir).expect("second open reads the key from Credential Manager");
    let rows = second.query("SELECT note FROM notes WHERE id = ?1", &[json!("n1")]).unwrap();
    assert_eq!(rows[0]["note"], json!("kept"));
    second.close().unwrap();
}

#[test]
fn when_the_credential_is_removed_the_database_is_refused_and_no_new_key_is_made() {
    let name = service("removed");
    let _cleanup = Cleanup(name.clone());
    let dir = scratch("windows-removed");
    let first = Database::new(Box::new(CredentialKeySource::new(Box::new(store(&name)))));
    first.open(&dir).expect("open");
    first.exec("CREATE TABLE notes (id TEXT PRIMARY KEY)").unwrap();
    first.close().unwrap();
    store(&name).remove().expect("remove the credential");
    let lost = Database::new(Box::new(CredentialKeySource::new(Box::new(store(&name)))));
    assert_eq!(lost.open(&dir), Err(DbError::KeyMissing));
    assert_eq!(store(&name).read(), Ok(None), "no new key was stored");
    assert!(dir.join(DATABASE_FILE).exists());
}
