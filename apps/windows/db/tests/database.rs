// Task 3.18.2. The five operations on a real SQLCipher database. Run in Codespaces by the task script, and on a Windows runner by the
// workflow `Windows app`. They use the same encryption code as task 3.17 (sis-cipher-check) and never print a key.
use serde_json::json;
use sis_cipher_check::file_contains;
use sis_windows_db::{Database, DbError, KeySource, KeyStoreNotReady, Value, DATABASE_FILE};
use std::path::PathBuf;
use std::sync::Arc;

const MARKER: &str = "WINDOWS-DB-PLAINTEXT-MARKER";

struct Fixed(String);

impl KeySource for Fixed {
    fn key(&self) -> Result<String, DbError> {
        Ok(self.0.clone())
    }
}

fn key_a() -> String {
    "a1".repeat(32)
}

fn key_b() -> String {
    "b2".repeat(32)
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("sis-windows-db-{}-{}", std::process::id(), name));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn database(key: String) -> Database {
    Database::new(Box::new(Fixed(key)))
}

fn opened(dir: &PathBuf, key: String) -> Database {
    let db = database(key);
    db.open(dir).expect("open");
    db
}

fn count(db: &Database, table: &str) -> Value {
    let rows = db.query(&format!("SELECT count(*) AS c FROM {table}"), &[]).expect("count");
    rows[0]["c"].clone()
}

// ---------------------------------------------------------------- open and close

#[test]
fn the_cipher_is_in_this_build_and_open_reports_its_version() {
    let dir = scratch("version");
    let db = database(key_a());
    let version = db.open(&dir).expect("open");
    assert!(!version.is_empty());
    println!("SQLCipher version in sis-windows-db: {version}");
    assert!(db.is_open());
}

#[test]
fn data_is_kept_after_close_and_read_back_by_a_new_database_object() {
    let dir = scratch("reopen");
    let db = opened(&dir, key_a());
    db.exec("CREATE TABLE pharmacies (id TEXT PRIMARY KEY, note TEXT NOT NULL)").unwrap();
    assert_eq!(db.run("INSERT INTO pharmacies (id, note) VALUES (?1, ?2)", &[json!("p1"), json!(MARKER)]), Ok(1));
    db.close().unwrap();
    assert!(!db.is_open());
    let again = opened(&dir, key_a());
    let rows = again.query("SELECT note FROM pharmacies WHERE id = ?1", &[json!("p1")]).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["note"], json!(MARKER));
}

#[test]
fn the_files_on_disk_hold_no_readable_text() {
    let dir = scratch("plain");
    let db = opened(&dir, key_a());
    db.exec("PRAGMA journal_mode = WAL").unwrap();
    db.exec("CREATE TABLE pharmacies (id TEXT PRIMARY KEY, note TEXT NOT NULL)").unwrap();
    db.run("INSERT INTO pharmacies (id, note) VALUES (?1, ?2)", &[json!("p1"), json!(MARKER)]).unwrap();
    db.close().unwrap();
    let path = dir.join(DATABASE_FILE);
    let wal = PathBuf::from(format!("{}-wal", path.display()));
    assert!(std::fs::metadata(&path).unwrap().len() > 0, "the database file must exist");
    for file in [&path, &wal] {
        for needle in [MARKER.as_bytes(), b"CREATE TABLE".as_slice(), b"pharmacies".as_slice(), b"SQLite format 3".as_slice()] {
            assert!(!file_contains(file, needle), "readable text found in {:?}", file.file_name());
        }
    }
}

#[test]
fn a_wrong_key_is_refused_and_leaves_nothing_open() {
    let dir = scratch("wrong");
    let db = opened(&dir, key_a());
    db.exec("CREATE TABLE t (id TEXT)").unwrap();
    db.close().unwrap();
    let other = database(key_b());
    let error = other.open(&dir).err().expect("a wrong key must be refused");
    assert_eq!(error, DbError::WrongKey);
    assert!(!other.is_open());
    assert_eq!(other.exec("SELECT 1").err(), Some(DbError::NotOpen));
    assert!(!error.message().contains(&key_b()));
    assert!(!format!("{error:?}").contains(&key_b()));
}

#[test]
fn without_a_key_store_nothing_is_opened_and_no_file_is_made() {
    let dir = scratch("pending");
    let db = Database::new(Box::new(KeyStoreNotReady));
    assert_eq!(db.open(&dir).err(), Some(DbError::KeyStoreNotReady));
    assert!(!db.is_open());
    assert!(!dir.join(DATABASE_FILE).exists());
}

#[test]
fn malformed_keys_from_the_key_source_are_refused_before_a_file_is_made() {
    let bad_keys: Vec<String> = vec![String::new(), "abc".to_string(), "g".repeat(64), "A".repeat(64), "a".repeat(63), "a".repeat(65), "0".repeat(64)];
    for (index, bad) in bad_keys.into_iter().enumerate() {
        let dir = scratch(&format!("badkey{index}"));
        let db = database(bad);
        assert_eq!(db.open(&dir).err(), Some(DbError::KeyInvalid), "key number {index}");
        assert!(!dir.join(DATABASE_FILE).exists(), "no file may be made for key number {index}");
    }
}

#[test]
fn a_second_open_is_refused_and_the_first_connection_keeps_working() {
    let dir = scratch("twice");
    let db = opened(&dir, key_a());
    assert_eq!(db.open(&dir).err(), Some(DbError::AlreadyOpen));
    assert_eq!(db.query("SELECT 1 AS one", &[]).unwrap()[0]["one"], json!(1));
}

#[test]
fn before_open_and_after_close_every_operation_says_not_open_and_close_is_harmless() {
    let dir = scratch("closed");
    let db = database(key_a());
    assert_eq!(db.exec("SELECT 1").err(), Some(DbError::NotOpen));
    assert_eq!(db.query("SELECT 1", &[]).err(), Some(DbError::NotOpen));
    assert_eq!(db.run("DELETE FROM t", &[]).err(), Some(DbError::NotOpen));
    assert_eq!(db.close(), Ok(()));
    db.open(&dir).unwrap();
    assert_eq!(db.close(), Ok(()));
    assert_eq!(db.close(), Ok(()));
    assert_eq!(db.query("SELECT 1", &[]).err(), Some(DbError::NotOpen));
}

#[test]
fn folders_with_arabic_letters_and_spaces_work() {
    let dir = scratch("arabic").join("صيدلية النور 1").join("بيانات");
    let db = opened(&dir, key_a());
    db.exec("CREATE TABLE t (id TEXT)").unwrap();
    assert!(dir.join(DATABASE_FILE).exists());
}

// ---------------------------------------------------------------- the guard, through the real operations

#[test]
fn forbidden_statements_are_refused_by_all_three_operations_and_nothing_is_written_outside() {
    let dir = scratch("forbidden");
    let db = opened(&dir, key_a());
    let outside = dir.join("outside.db");
    let attach = format!("ATTACH DATABASE '{}' AS outside", outside.display());
    let statements = [attach.as_str(), "PRAGMA key = 'x'", "PRAGMA rekey = 'x'", "PRAGMA cipher_page_size = 512", "VACUUM INTO 'copy.db'", "SELECT sqlcipher_export('plain')"];
    for sql in statements {
        assert_eq!(db.exec(sql).err(), Some(DbError::ForbiddenStatement), "exec {sql:?}");
        assert_eq!(db.query(sql, &[]).err(), Some(DbError::ForbiddenStatement), "query {sql:?}");
        assert_eq!(db.run(sql, &[]).err(), Some(DbError::ForbiddenStatement), "run {sql:?}");
    }
    assert!(!outside.exists(), "nothing may be written outside the encrypted file");
    assert!(!dir.join("copy.db").exists());
    db.exec("CREATE TABLE still_works (id TEXT)").unwrap();
}

// ---------------------------------------------------------------- values

#[test]
fn strings_integers_reals_and_null_go_in_and_come_out_unchanged_including_arabic() {
    let dir = scratch("values");
    let db = opened(&dir, key_a());
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER, r REAL, note TEXT, z TEXT)").unwrap();
    let values = [json!("a"), json!(7), json!(2.5), json!("دواء الباراسيتامول 500 مجم"), Value::Null];
    assert_eq!(db.run("INSERT INTO t (id, n, r, note, z) VALUES (?1, ?2, ?3, ?4, ?5)", &values), Ok(1));
    let rows = db.query("SELECT id, n, r, note, z FROM t", &[]).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["id"], json!("a"));
    assert_eq!(rows[0]["n"], json!(7));
    assert_eq!(rows[0]["r"], json!(2.5));
    assert_eq!(rows[0]["note"], json!("دواء الباراسيتامول 500 مجم"));
    assert_eq!(rows[0]["z"], Value::Null);
}

#[test]
fn a_value_that_looks_like_sql_is_data_and_never_a_command() {
    let dir = scratch("inject");
    let db = opened(&dir, key_a());
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY, note TEXT)").unwrap();
    let evil = "x'); DROP TABLE t; --";
    db.run("INSERT INTO t (id, note) VALUES (?1, ?2)", &[json!("a"), json!(evil)]).unwrap();
    let rows = db.query("SELECT note FROM t WHERE note = ?1", &[json!(evil)]).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["note"], json!(evil));
}

#[test]
fn parameters_that_are_not_text_a_number_or_null_are_refused() {
    let dir = scratch("params");
    let db = opened(&dir, key_a());
    db.exec("CREATE TABLE t (id TEXT)").unwrap();
    let bad = [json!(true), json!([1, 2]), json!({"a": 1}), json!(u64::MAX)];
    for value in bad {
        assert_eq!(db.run("INSERT INTO t (id) VALUES (?1)", &[value.clone()]).err(), Some(DbError::InvalidParameter), "{value}");
        assert_eq!(db.query("SELECT ?1 AS v", &[value.clone()]).err(), Some(DbError::InvalidParameter), "{value}");
    }
    assert_eq!(count(&db, "t"), json!(0));
}

#[test]
fn the_wrong_number_of_parameters_is_an_error_and_never_a_crash() {
    let dir = scratch("count");
    let db = opened(&dir, key_a());
    assert!(matches!(db.query("SELECT ?1 AS v", &[]).err(), Some(DbError::Sql(_))));
    assert!(matches!(db.query("SELECT 1 AS v", &[json!(1)]).err(), Some(DbError::Sql(_))));
}

#[test]
fn a_blob_a_huge_integer_and_two_columns_with_one_name_are_refused_instead_of_being_changed() {
    let dir = scratch("unsupported");
    let db = opened(&dir, key_a());
    db.exec("CREATE TABLE b (x BLOB); INSERT INTO b VALUES (x'00ff'); CREATE TABLE n (x INTEGER); INSERT INTO n VALUES (9007199254740993)").unwrap();
    assert_eq!(db.query("SELECT x FROM b", &[]).err(), Some(DbError::UnsupportedValue));
    assert_eq!(db.query("SELECT x FROM n", &[]).err(), Some(DbError::UnsupportedValue));
    assert_eq!(db.query("SELECT 1 AS a, 2 AS a", &[]).err(), Some(DbError::DuplicateColumn));
    db.exec("INSERT INTO n VALUES (9007199254740991)").unwrap();
    assert_eq!(db.query("SELECT x FROM n WHERE x = 9007199254740991", &[]).unwrap()[0]["x"], json!(9007199254740991i64));
}

// ---------------------------------------------------------------- errors

#[test]
fn a_unique_violation_gives_sqlites_text_without_the_row_values() {
    let dir = scratch("unique");
    let db = opened(&dir, key_a());
    db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE)").unwrap();
    db.run("INSERT INTO users (id, username) VALUES (?1, ?2)", &[json!("u1"), json!("SECRET-NAME")]).unwrap();
    let error = db.run("INSERT INTO users (id, username) VALUES (?1, ?2)", &[json!("u2"), json!("SECRET-NAME")]).err().expect("must fail");
    match &error {
        DbError::Sql(text) => {
            assert!(text.contains("UNIQUE constraint failed"), "{text}");
            assert!(!text.contains("SECRET-NAME"), "a row value leaked into the error");
        }
        other => panic!("expected a Sql error, got {other:?}"),
    }
    assert_eq!(error.code(), "sql");
    assert!(error.message().contains("UNIQUE constraint"));
}

#[test]
fn the_text_of_a_rule_raised_by_a_trigger_reaches_the_caller() {
    let dir = scratch("rule");
    let db = opened(&dir, key_a());
    db.exec("CREATE TABLE audit (id TEXT PRIMARY KEY); CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'append_only'); END; INSERT INTO audit VALUES ('a1')").unwrap();
    let error = db.run("DELETE FROM audit WHERE id = ?1", &[json!("a1")]).err().expect("must fail");
    match error {
        DbError::Sql(text) => assert!(text.contains("append_only"), "{text}"),
        other => panic!("expected a Sql error, got {other:?}"),
    }
    assert_eq!(count(&db, "audit"), json!(1));
}

#[test]
fn a_syntax_error_is_a_sql_error_and_the_connection_stays_usable() {
    let dir = scratch("syntax");
    let db = opened(&dir, key_a());
    assert!(matches!(db.exec("CREATE TABEL oops (id TEXT)").err(), Some(DbError::Sql(_))));
    assert!(matches!(db.query("SELEKT 1", &[]).err(), Some(DbError::Sql(_))));
    assert_eq!(db.query("SELECT 1 AS one", &[]).unwrap()[0]["one"], json!(1));
}

#[test]
fn error_codes_are_fixed_words() {
    assert_eq!(DbError::NotOpen.code(), "not_open");
    assert_eq!(DbError::AlreadyOpen.code(), "already_open");
    assert_eq!(DbError::KeyStoreNotReady.code(), "key_store_not_ready");
    assert_eq!(DbError::KeyInvalid.code(), "key_invalid");
    assert_eq!(DbError::CipherUnavailable.code(), "cipher_unavailable");
    assert_eq!(DbError::WrongKey.code(), "wrong_key");
    assert_eq!(DbError::ForbiddenStatement.code(), "forbidden_statement");
    assert_eq!(DbError::Busy.message(), "database is locked");
}

// ---------------------------------------------------------------- transactions and several callers

#[test]
fn begin_commit_and_rollback_sent_as_separate_calls_belong_to_one_connection() {
    let dir = scratch("transaction");
    let db = opened(&dir, key_a());
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY)").unwrap();
    db.exec("BEGIN IMMEDIATE").unwrap();
    db.run("INSERT INTO t (id) VALUES (?1)", &[json!("a")]).unwrap();
    db.exec("ROLLBACK").unwrap();
    assert_eq!(count(&db, "t"), json!(0));
    db.exec("BEGIN IMMEDIATE").unwrap();
    db.run("INSERT INTO t (id) VALUES (?1)", &[json!("b")]).unwrap();
    db.exec("COMMIT").unwrap();
    assert_eq!(count(&db, "t"), json!(1));
}

#[test]
fn several_threads_calling_at_once_lose_no_write() {
    let dir = scratch("threads");
    let db = Arc::new(opened(&dir, key_a()));
    db.exec("CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER)").unwrap();
    let mut handles = Vec::new();
    for thread in 0..4 {
        let db = Arc::clone(&db);
        handles.push(std::thread::spawn(move || {
            for i in 0..25 {
                db.run("INSERT INTO t (id, n) VALUES (?1, ?2)", &[json!(format!("{thread}-{i}")), json!(i)]).expect("insert");
            }
        }));
    }
    for handle in handles {
        handle.join().expect("thread");
    }
    assert_eq!(count(&db, "t"), json!(100));
}

#[test]
fn the_pragmas_the_app_sets_at_start_work_through_exec_and_query() {
    let dir = scratch("pragmas");
    let db = opened(&dir, key_a());
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;").unwrap();
    db.exec("PRAGMA foreign_keys = ON").unwrap();
    assert_eq!(db.query("PRAGMA foreign_keys", &[]).unwrap()[0]["foreign_keys"], json!(1));
    let version = db.query("PRAGMA cipher_version", &[]).unwrap();
    assert!(version[0]["cipher_version"].is_string());
}

// ---------------------------------------------------------------- task 3.18.3: the key source is told which file is opened

struct Spy {
    seen: std::sync::Arc<std::sync::Mutex<Option<PathBuf>>>,
}

impl KeySource for Spy {
    fn key(&self) -> Result<String, DbError> {
        Ok(key_a())
    }

    fn key_for(&self, database_file: &std::path::Path) -> Result<String, DbError> {
        *self.seen.lock().unwrap() = Some(database_file.to_path_buf());
        Ok(key_a())
    }
}

#[test]
fn open_asks_the_key_source_with_the_real_database_path() {
    let dir = scratch("key-for-path");
    let seen = std::sync::Arc::new(std::sync::Mutex::new(None));
    let db = Database::new(Box::new(Spy { seen: seen.clone() }));
    db.open(&dir).expect("open");
    assert_eq!(*seen.lock().unwrap(), Some(dir.join(DATABASE_FILE)));
}

#[test]
fn the_two_codes_of_the_key_store_are_stable_words() {
    assert_eq!(DbError::KeyMissing.code(), "key_missing");
    assert_eq!(DbError::KeyStoreFailed.code(), "key_store_failed");
    assert_eq!(DbError::KeyMissing.message(), "database error: key_missing");
}
