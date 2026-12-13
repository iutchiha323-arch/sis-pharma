//! Task 3.17: opens a database with SQLCipher using a raw 256-bit key, like `packages/db/src/encryption.ts` does on Android.
//! The key is passed in by the caller. This crate never creates, stores or prints a key (key storage on Windows is decided in 3.18).
use rusqlite::Connection;
use std::path::Path;

#[derive(Debug, PartialEq, Eq)]
pub enum CipherError {
    KeyInvalid,
    CipherUnavailable,
    WrongKey,
    Database,
}

fn key_is_valid(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Applies the key and proves it works. Fails closed if SQLCipher is not really in the binary (PRAGMA key is then ignored).
pub fn open_encrypted(path: &Path, key: &str) -> Result<Connection, CipherError> {
    if !key_is_valid(key) {
        return Err(CipherError::KeyInvalid);
    }
    let conn = Connection::open(path).map_err(|_| CipherError::Database)?;
    conn.execute_batch(&format!("PRAGMA key = \"x'{key}'\";"))
        .map_err(|_| CipherError::Database)?;
    let version: Option<String> = conn
        .query_row("PRAGMA cipher_version", [], |r| r.get(0))
        .ok();
    if version.map_or(true, |v| v.is_empty()) {
        return Err(CipherError::CipherUnavailable);
    }
    conn.query_row("SELECT count(*) FROM sqlite_schema", [], |r| r.get::<_, i64>(0))
        .map_err(|_| CipherError::WrongKey)?;
    Ok(conn)
}

/// The SQLCipher version string of this build (for the report only).
pub fn cipher_version(conn: &Connection) -> Option<String> {
    conn.query_row("PRAGMA cipher_version", [], |r| r.get(0)).ok()
}

/// True if `needle` can be read in the raw bytes of the file (the same idea as `scanForPlaintext` in packages/db/src/file-scan.ts).
pub fn file_contains(path: &Path, needle: &[u8]) -> bool {
    match std::fs::read(path) {
        Ok(bytes) => !needle.is_empty() && bytes.windows(needle.len()).any(|w| w == needle),
        Err(_) => false,
    }
}

/// Opens a throwaway in-memory database and returns the SQLCipher version, or None if SQLCipher is not in this binary.
/// Used by the Tauri shell to prove SQLCipher and Tauri are linked into the SAME program. The key is a throwaway, never stored.
pub fn build_cipher_version() -> Option<String> {
    let throwaway = "ab".repeat(32);
    let conn = open_encrypted(Path::new(":memory:"), &throwaway).ok()?;
    cipher_version(&conn)
}
