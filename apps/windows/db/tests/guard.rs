// Task 3.18.2. The guard that refuses SQL the page may never run. It reads words, so quoted text and comments are not mistaken for commands.
use sis_windows_db::{check_sql, DbError};

#[test]
fn the_statements_the_app_really_uses_are_allowed() {
    let allowed = [
        "PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;",
        "PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;",
        "PRAGMA table_info(products)",
        "PRAGMA wal_checkpoint(TRUNCATE)",
        "PRAGMA cipher_version",
        "BEGIN IMMEDIATE",
        "COMMIT",
        "ROLLBACK",
        "VACUUM",
        "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)",
        "SELECT key, value FROM settings WHERE key = ?1",
        "INSERT INTO settings (key, value) VALUES ('rekey', 'x')",
        "SELECT attachments FROM documents",
        "SELECT 'ATTACH DATABASE', 'PRAGMA key', 'load_extension' AS note",
        "-- ATTACH DATABASE 'x' AS x\nSELECT 1",
        "/* PRAGMA rekey = 'x'; */ SELECT 1",
        "SELECT \"attach\" FROM t",
        "CREATE TRIGGER no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'append_only'); END",
        "SELECT 'it''s attach' AS note",
    ];
    for sql in allowed {
        assert_eq!(check_sql(sql), Ok(()), "should be allowed: {sql:?}");
    }
}

#[test]
fn key_and_cipher_pragmas_are_refused_in_every_spelling() {
    let refused = [
        "PRAGMA key = 'x'",
        "pragma KEY='x'",
        "PRAGMA main.key = 'x'",
        "PRAGMA main . key = 'x'",
        "PRAGMA /* c */ key = 'x'",
        "PRAGMA\nkey = 'x'",
        "PRAGMA 'key' = 'x'",
        "PRAGMA \"key\" = 'x'",
        "PRAGMA [key] = 'x'",
        "PRAGMA `key` = 'x'",
        "PRAGMA rekey = 'x'",
        "PRAGMA hexkey = 'x'",
        "PRAGMA kdf_iter = 1",
        "PRAGMA cipher_page_size = 8192",
        "PRAGMA cipher_migrate",
        "PRAGMA cipher_default_kdf_iter = 1",
        "SELECT 1; PRAGMA key = 'x'",
        "EXPLAIN PRAGMA key = 'x'",
    ];
    for sql in refused {
        assert_eq!(check_sql(sql), Err(DbError::ForbiddenStatement), "should be refused: {sql:?}");
    }
}

#[test]
fn writing_outside_the_encrypted_file_and_loading_code_are_refused() {
    let refused = [
        "ATTACH DATABASE 'other.db' AS other",
        "attach 'other.db' as other",
        "  AtTaCh DATABASE ':memory:' AS m",
        "SELECT 1; ATTACH DATABASE 'x' AS x",
        "SELECT 1;\nATTACH DATABASE 'x' AS x",
        "VACUUM INTO 'copy.db'",
        "vacuum main into 'copy.db'",
        "VACUUM;\nVACUUM INTO 'copy.db'",
        "SELECT sqlcipher_export('plain')",
        "SELECT load_extension('evil')",
        "SELECT 1\0",
    ];
    for sql in refused {
        assert_eq!(check_sql(sql), Err(DbError::ForbiddenStatement), "should be refused: {sql:?}");
    }
}

#[test]
fn a_plain_vacuum_next_to_an_into_in_another_statement_is_not_confused() {
    assert_eq!(check_sql("VACUUM; INSERT INTO t (a) SELECT a FROM u"), Ok(()));
}
