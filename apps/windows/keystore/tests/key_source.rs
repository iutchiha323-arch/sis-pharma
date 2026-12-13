// Task 3.18.3. The rules of the key source, on any system (an in-memory store stands in for Windows Credential Manager), and the key source
// together with a real SQLCipher database. The real Windows store is tested in `windows_store.rs` (Windows only). No test prints a key.
mod common;

use common::{scratch, Shared};
use serde_json::json;
use sis_cipher_check::file_contains;
use sis_windows_db::{Database, DbError, KeySource, DATABASE_FILE};
use sis_windows_keystore::{CredentialKeySource, StoreError};

const MARKER: &str = "KEYSTORE-PLAINTEXT-MARKER";
// The key a fixed random source makes: the bytes 1, 2, 3 ... 32 as hex.
const FIXED_KEY: &str = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20";

fn source(store: &Shared) -> CredentialKeySource {
    CredentialKeySource::new(Box::new(store.clone()))
}

fn fixed_random(buffer: &mut [u8]) -> Result<(), StoreError> {
    for (index, byte) in buffer.iter_mut().enumerate() {
        *byte = (index as u8) + 1;
    }
    Ok(())
}

fn zero_random(buffer: &mut [u8]) -> Result<(), StoreError> {
    for byte in buffer.iter_mut() {
        *byte = 0;
    }
    Ok(())
}

fn failing_random(_buffer: &mut [u8]) -> Result<(), StoreError> {
    Err(StoreError)
}

fn is_key(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

// ---------------------------------------------------------------- making and reusing the key

#[test]
fn a_new_key_is_64_lowercase_hex_and_is_kept_in_the_store() {
    let dir = scratch("new-key");
    let store = Shared::new();
    let key = source(&store).key_for(&dir.join(DATABASE_FILE)).expect("key");
    assert!(is_key(&key));
    assert_eq!(store.current(), Some(key));
}

#[test]
fn a_fixed_random_source_gives_the_hex_of_its_bytes() {
    let dir = scratch("fixed");
    let store = Shared::new();
    let key = CredentialKeySource::with_random(Box::new(store.clone()), fixed_random).key_for(&dir.join(DATABASE_FILE));
    assert_eq!(key, Ok(FIXED_KEY.to_string()));
}

#[test]
fn the_same_key_comes_back_and_the_random_source_is_not_asked_again() {
    let dir = scratch("same-key");
    let store = Shared::new();
    let first = source(&store).key_for(&dir.join(DATABASE_FILE)).expect("first");
    // A source whose random function always fails would show it if a second key were attempted.
    let second = CredentialKeySource::with_random(Box::new(store.clone()), failing_random).key_for(&dir.join(DATABASE_FILE));
    assert_eq!(second, Ok(first.clone()));
    assert_eq!(source(&store).key(), Ok(first));
}

#[test]
fn two_installs_get_different_keys() {
    let dir = scratch("two-installs");
    let first = source(&Shared::new()).key_for(&dir.join(DATABASE_FILE)).expect("first");
    let second = source(&Shared::new()).key_for(&dir.join(DATABASE_FILE)).expect("second");
    assert!(is_key(&first) && is_key(&second));
    assert_ne!(first, second);
}

#[test]
fn a_folder_that_does_not_exist_yet_is_a_first_run() {
    let dir = scratch("first-run").join("not").join("made").join("yet");
    let store = Shared::new();
    assert!(source(&store).key_for(&dir.join(DATABASE_FILE)).is_ok());
}

#[test]
fn an_empty_file_does_not_block_a_new_key() {
    let dir = scratch("empty-file");
    std::fs::write(dir.join(DATABASE_FILE), b"").unwrap();
    let store = Shared::new();
    assert!(source(&store).key_for(&dir.join(DATABASE_FILE)).is_ok());
    assert!(store.current().is_some());
}

// ---------------------------------------------------------------- refusing

#[test]
fn without_a_file_path_a_missing_key_is_never_made() {
    let store = Shared::new();
    assert_eq!(source(&store).key(), Err(DbError::KeyMissing));
    assert_eq!(store.current(), None);
}

#[test]
fn an_existing_database_without_its_key_is_refused_and_no_key_is_made() {
    let dir = scratch("lost-key");
    let file = dir.join(DATABASE_FILE);
    let bytes: Vec<u8> = (0..4096u32).map(|n| (n % 251) as u8).collect();
    std::fs::write(&file, &bytes).unwrap();
    let store = Shared::new();
    assert_eq!(source(&store).key_for(&file), Err(DbError::KeyMissing));
    assert_eq!(store.current(), None, "no new key was stored");
    assert_eq!(std::fs::read(&file).unwrap(), bytes, "the file was not touched");
}

#[test]
fn a_stored_value_that_is_not_a_key_is_refused_and_left_alone() {
    let dir = scratch("bad-value");
    let file = dir.join(DATABASE_FILE);
    let too_short = "a".repeat(63);
    let upper_case = "A".repeat(64);
    let not_hex = "g".repeat(64);
    for value in ["not a key", "", too_short.as_str(), upper_case.as_str(), not_hex.as_str()] {
        let store = Shared::holding(value);
        assert_eq!(source(&store).key_for(&file), Err(DbError::KeyInvalid), "key_for: {value:?}");
        assert_eq!(source(&store).key(), Err(DbError::KeyInvalid), "key: {value:?}");
        assert_eq!(store.current(), Some(value.to_string()), "left as it was");
    }
}

#[test]
fn a_store_that_cannot_be_read_gives_key_store_failed_and_creates_nothing() {
    let dir = scratch("read-fails");
    let store = Shared::new();
    store.fail_reads(true);
    assert_eq!(source(&store).key_for(&dir.join(DATABASE_FILE)), Err(DbError::KeyStoreFailed));
    assert_eq!(source(&store).key(), Err(DbError::KeyStoreFailed));
    assert_eq!(store.current(), None);
}

#[test]
fn a_store_that_cannot_write_gives_key_store_failed() {
    let dir = scratch("write-fails");
    let store = Shared::new();
    store.fail_writes(true);
    assert_eq!(source(&store).key_for(&dir.join(DATABASE_FILE)), Err(DbError::KeyStoreFailed));
    assert_eq!(store.current(), None);
}

#[test]
fn a_write_that_was_not_kept_is_caught_by_the_read_back() {
    let dir = scratch("lost-write");
    let store = Shared::new();
    store.lose_writes(true);
    assert_eq!(source(&store).key_for(&dir.join(DATABASE_FILE)), Err(DbError::KeyStoreFailed));
}

#[test]
fn a_failing_or_all_zero_random_source_stores_nothing() {
    let dir = scratch("bad-random");
    let file = dir.join(DATABASE_FILE);
    let store = Shared::new();
    assert_eq!(CredentialKeySource::with_random(Box::new(store.clone()), failing_random).key_for(&file), Err(DbError::KeyStoreFailed));
    assert_eq!(CredentialKeySource::with_random(Box::new(store.clone()), zero_random).key_for(&file), Err(DbError::KeyStoreFailed));
    assert_eq!(store.current(), None);
}

#[test]
fn errors_never_show_the_stored_value() {
    let secret = "secret-text-that-must-not-leak";
    let store = Shared::holding(secret);
    let dir = scratch("no-leak");
    let error = source(&store).key_for(&dir.join(DATABASE_FILE)).unwrap_err();
    let shown = format!("{error:?} {error} {}", error.code());
    assert!(!shown.contains(secret));
    assert_eq!(error.code(), "key_invalid");
    assert_eq!(DbError::KeyMissing.code(), "key_missing");
    assert_eq!(DbError::KeyStoreFailed.code(), "key_store_failed");
}

// ---------------------------------------------------------------- with a real SQLCipher database

#[test]
fn the_database_opens_with_the_made_key_and_opens_again_with_the_stored_one() {
    let dir = scratch("database-flow");
    let store = Shared::new();
    let db = Database::new(Box::new(CredentialKeySource::with_random(Box::new(store.clone()), fixed_random)));
    db.open(&dir).expect("first open makes the key");
    db.exec("CREATE TABLE notes (id TEXT PRIMARY KEY, note TEXT NOT NULL)").unwrap();
    db.run("INSERT INTO notes (id, note) VALUES (?1, ?2)", &[json!("n1"), json!(MARKER)]).unwrap();
    db.close().unwrap();
    let file = dir.join(DATABASE_FILE);
    assert_eq!(store.current(), Some(FIXED_KEY.to_string()));
    assert!(!file_contains(&file, MARKER.as_bytes()), "the file holds no readable text");
    assert!(!file_contains(&file, FIXED_KEY.as_bytes()), "the key is not written in the file");
    let again = Database::new(Box::new(source(&store)));
    again.open(&dir).expect("second open uses the stored key");
    let rows = again.query("SELECT note FROM notes WHERE id = ?1", &[json!("n1")]).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["note"], json!(MARKER));
}

#[test]
fn a_lost_key_leaves_the_database_untouched_and_no_new_key_is_made() {
    let dir = scratch("lost-key-database");
    let store = Shared::new();
    let db = Database::new(Box::new(CredentialKeySource::with_random(Box::new(store.clone()), fixed_random)));
    db.open(&dir).expect("open");
    db.exec("CREATE TABLE notes (id TEXT PRIMARY KEY)").unwrap();
    db.close().unwrap();
    let file = dir.join(DATABASE_FILE);
    let before = std::fs::read(&file).unwrap();
    let empty_store = Shared::new();
    let lost = Database::new(Box::new(source(&empty_store)));
    assert_eq!(lost.open(&dir), Err(DbError::KeyMissing));
    assert!(!lost.is_open());
    assert_eq!(empty_store.current(), None, "no new key");
    assert_eq!(std::fs::read(&file).unwrap(), before, "the database file is byte for byte the same");
}

#[test]
fn another_valid_key_does_not_open_the_database() {
    let dir = scratch("other-key");
    let store = Shared::new();
    let db = Database::new(Box::new(CredentialKeySource::with_random(Box::new(store.clone()), fixed_random)));
    db.open(&dir).expect("open");
    db.exec("CREATE TABLE notes (id TEXT PRIMARY KEY)").unwrap();
    db.close().unwrap();
    let other = Shared::holding(&"c3".repeat(32));
    let wrong = Database::new(Box::new(source(&other)));
    assert_eq!(wrong.open(&dir), Err(DbError::WrongKey));
    assert_eq!(other.current(), Some("c3".repeat(32)), "the stored value was not replaced");
}

#[test]
fn a_store_that_fails_gives_key_store_failed_through_open_and_creates_no_file() {
    let dir = scratch("open-store-fails");
    let store = Shared::new();
    store.fail_reads(true);
    let db = Database::new(Box::new(source(&store)));
    assert_eq!(db.open(&dir), Err(DbError::KeyStoreFailed));
    assert!(!dir.join(DATABASE_FILE).exists());
}
