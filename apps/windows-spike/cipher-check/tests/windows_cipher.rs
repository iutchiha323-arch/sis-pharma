// Task 3.17. Run on Windows by .github/workflows/windows-cipher.yml (and runs on any system with `cargo test`).
use sis_cipher_check::{cipher_version, file_contains, open_encrypted, CipherError};
use std::path::PathBuf;

const MARKER: &str = "WINDOWS-PLAINTEXT-MARKER";

fn random_key() -> String {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).expect("the system random source");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("sis-cipher-{}-{}", std::process::id(), name));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir.join("test.db")
}

fn write_marker(path: &PathBuf, key: &str) {
    let conn = open_encrypted(path, key).expect("open with the right key");
    conn.execute_batch("PRAGMA journal_mode = WAL;").ok();
    conn.execute_batch("CREATE TABLE pharmacies (id TEXT PRIMARY KEY, note TEXT NOT NULL);").unwrap();
    conn.execute("INSERT INTO pharmacies (id, note) VALUES (?1, ?2)", ["p1", MARKER]).unwrap();
    drop(conn); // closing checkpoints the WAL into the main file
}

#[test]
fn the_cipher_is_really_in_this_build() {
    let path = scratch("version");
    let conn = open_encrypted(&path, &random_key()).expect("open");
    let version = cipher_version(&conn).expect("cipher_version must answer");
    assert!(!version.is_empty());
    println!("SQLCipher version on this system: {version}");
}

#[test]
fn data_is_kept_and_read_back_after_a_reopen() {
    let path = scratch("reopen");
    let key = random_key();
    write_marker(&path, &key);
    let conn = open_encrypted(&path, &key).expect("reopen with the same key");
    let note: String = conn.query_row("SELECT note FROM pharmacies WHERE id = 'p1'", [], |r| r.get(0)).unwrap();
    assert_eq!(note, MARKER);
}

#[test]
fn the_file_on_disk_holds_no_readable_text() {
    let path = scratch("plain");
    write_marker(&path, &random_key());
    let wal = PathBuf::from(format!("{}-wal", path.display()));
    let journal = PathBuf::from(format!("{}-journal", path.display()));
    for file in [&path, &wal, &journal] {
        for needle in [MARKER.as_bytes(), b"CREATE TABLE".as_slice(), b"pharmacies".as_slice(), b"SQLite format 3".as_slice()] {
            assert!(!file_contains(file, needle), "readable text found in {:?}", file.file_name());
        }
    }
    assert!(std::fs::metadata(&path).unwrap().len() > 0, "the database file must exist");
}

#[test]
fn the_scan_itself_can_see_plain_text() {
    // Without this, a scan that never finds anything would prove nothing: a plain SQLite file must be caught.
    let path = scratch("control");
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch("CREATE TABLE pharmacies (id TEXT, note TEXT);").unwrap();
    conn.execute("INSERT INTO pharmacies VALUES ('p1', ?1)", [MARKER]).unwrap();
    drop(conn);
    assert!(file_contains(&path, MARKER.as_bytes()));
    assert!(file_contains(&path, b"SQLite format 3"));
}

#[test]
fn a_wrong_key_is_refused_and_a_missing_key_does_not_open_it() {
    let path = scratch("wrong");
    write_marker(&path, &random_key());
    assert_eq!(open_encrypted(&path, &random_key()).err(), Some(CipherError::WrongKey));
    // No key at all: the file must not be readable as a plain database.
    let plain = rusqlite::Connection::open(&path).unwrap();
    assert!(plain.query_row("SELECT count(*) FROM sqlite_schema", [], |r| r.get::<_, i64>(0)).is_err());
}

#[test]
fn malformed_keys_are_refused_before_anything_is_opened() {
    let path = scratch("badkey");
    let bad_keys: Vec<String> = vec![
        String::new(),
        "abc".to_string(),
        "g".repeat(64),
        "A".repeat(64),
        "a".repeat(63),
        "a".repeat(65),
        "x'; DROP TABLE a; --".to_string(),
    ];
    for bad in &bad_keys {
        assert_eq!(open_encrypted(&path, bad).err(), Some(CipherError::KeyInvalid), "key {bad:?}");
    }
    assert!(!path.exists(), "no file may be created for a refused key");
}

#[test]
fn paths_with_arabic_letters_and_spaces_work() {
    // Windows user names and folders are often not ASCII.
    let base = scratch("arabic");
    let dir = base.parent().unwrap().join("صيدلية النور 1");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("بيانات.db");
    let key = random_key();
    write_marker(&path, &key);
    assert!(open_encrypted(&path, &key).is_ok());
}
