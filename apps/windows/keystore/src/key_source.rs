//! The key source of the Windows app: reads the key from a `SecretStore`, makes one the first time, and refuses to make one over an existing database.
//! The decision table of `key_for` (the only place a key is made):
//!   stored value is a valid key             -> use it
//!   stored value is something else          -> `key_invalid`, nothing changed
//!   store cannot be read                    -> `key_store_failed`, nothing created
//!   nothing stored, database file has bytes -> `key_missing`, nothing created (the data is not readable without its key, and a new key would not change that)
//!   nothing stored, no database yet         -> make 32 random bytes, store them as 64 hex characters, read them back, use them
//! `key()` (no file known) never makes a key: it answers `key_missing` when nothing is stored.
use crate::store::{SecretStore, StoreError};
use sis_windows_db::{DbError, KeySource};
use std::path::Path;

/// Fills the buffer with random bytes. A plain function so a test can put a fixed or a failing one in its place.
pub type RandomFn = fn(&mut [u8]) -> Result<(), StoreError>;

fn os_random(buffer: &mut [u8]) -> Result<(), StoreError> {
    getrandom::fill(buffer).map_err(|_| StoreError)
}

fn hex_of(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut text = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        text.push(DIGITS[(byte >> 4) as usize] as char);
        text.push(DIGITS[(byte & 0x0f) as usize] as char);
    }
    text
}

/// 64 lowercase hex characters, the same shape `sis_cipher_check::open_encrypted` accepts.
fn is_valid_key(key: &str) -> bool {
    key.len() == 64 && key.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// True when the file may hold data: it has bytes, or we cannot tell. Only "not there" and "empty" count as no database
/// (an unreadable file must never be answered with a new key).
fn database_may_have_data(file: &Path) -> bool {
    match std::fs::metadata(file) {
        Ok(meta) => meta.len() > 0,
        Err(error) => error.kind() != std::io::ErrorKind::NotFound,
    }
}

pub struct CredentialKeySource {
    store: Box<dyn SecretStore>,
    random: RandomFn,
}

impl CredentialKeySource {
    pub fn new(store: Box<dyn SecretStore>) -> CredentialKeySource {
        CredentialKeySource { store, random: os_random }
    }

    /// Same, with another random source. For tests only: the program uses `new`.
    pub fn with_random(store: Box<dyn SecretStore>, random: RandomFn) -> CredentialKeySource {
        CredentialKeySource { store, random }
    }

    fn read_key(&self) -> Result<Option<String>, DbError> {
        match self.store.read() {
            Ok(Some(key)) if is_valid_key(&key) => Ok(Some(key)),
            Ok(Some(_)) => Err(DbError::KeyInvalid),
            Ok(None) => Ok(None),
            Err(_) => Err(DbError::KeyStoreFailed),
        }
    }

    fn create_key(&self) -> Result<String, DbError> {
        let mut bytes = [0u8; 32];
        (self.random)(&mut bytes).map_err(|_| DbError::KeyStoreFailed)?;
        if bytes.iter().all(|&b| b == 0) {
            return Err(DbError::KeyStoreFailed); // an all-zero "random" key is a broken random source, never a key
        }
        let key = hex_of(&bytes);
        self.store.write(&key).map_err(|_| DbError::KeyStoreFailed)?;
        // Read it back before it is used: a database made with a key that was not really kept could never be opened again.
        match self.store.read() {
            Ok(Some(stored)) if stored == key => Ok(key),
            _ => Err(DbError::KeyStoreFailed),
        }
    }
}

impl KeySource for CredentialKeySource {
    fn key(&self) -> Result<String, DbError> {
        self.read_key()?.ok_or(DbError::KeyMissing)
    }

    fn key_for(&self, database_file: &Path) -> Result<String, DbError> {
        if let Some(key) = self.read_key()? {
            return Ok(key);
        }
        if database_may_have_data(database_file) {
            return Err(DbError::KeyMissing);
        }
        self.create_key()
    }
}
