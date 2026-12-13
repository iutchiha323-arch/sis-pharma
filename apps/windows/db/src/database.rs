//! One SQLCipher connection and the five operations of task 3.18.2: open, exec, query, run, close.
//! What this file decides:
//! - The page never gives a key and never gives a path. The key comes from a `KeySource` (task 3.18.3: Windows Credential Manager, crate `apps/windows/keystore`),
//!   the file is always `sis-pharma.db` inside the folder Rust chooses.
//! - The opening code of task 3.17 (`sis_cipher_check::open_encrypted`) does the real work: it checks the key format, applies it and
//!   proves SQLCipher is really in the program and that the key opens the file. This file adds no second way to open a database.
//! - ONE connection, behind a lock. Calls from the page therefore run one at a time, so `BEGIN IMMEDIATE` ... `COMMIT` sent as separate
//!   calls belongs to the same connection (as on Android). Keeping two transactions apart is the job of the TypeScript storage layer.
//! - Errors carry fixed codes. Only `Sql` carries text (SQLite's own, never a row value); see `error.rs`.
//! Not done here: wiping the key from memory after the open (decided in 3.18.3: no `zeroize` crate, see docs/windows/WINDOWS-APP.md).
use crate::error::DbError;
use crate::guard::check_sql;
use crate::value::{json_of, param_of};
use rusqlite::{params_from_iter, Connection, ErrorCode};
use serde_json::{Map, Value};
use sis_cipher_check::{cipher_version, open_encrypted, CipherError};
use std::path::Path;
use std::sync::Mutex;

/// The only database file the Windows app opens, inside the folder Rust passes to `open`.
pub const DATABASE_FILE: &str = "sis-pharma.db";

/// Where the database key comes from. The key is 64 lowercase hex characters (256 bits), like on Android.
pub trait KeySource: Send + Sync {
    fn key(&self) -> Result<String, DbError>;

    /// The key for this database file. `open` always calls this one. The default is `key()`; the Windows key store overrides it because it
    /// must know whether the file already holds data before it may make a new key (task 3.18.3).
    fn key_for(&self, _database_file: &Path) -> Result<String, DbError> {
        self.key()
    }
}

/// A key source that has no key: opening refuses with `key_store_not_ready` and touches no file. The real program uses it on any system but Windows.
pub struct KeyStoreNotReady;

impl KeySource for KeyStoreNotReady {
    fn key(&self) -> Result<String, DbError> {
        Err(DbError::KeyStoreNotReady)
    }
}

pub struct Database {
    key_source: Box<dyn KeySource>,
    connection: Mutex<Option<Connection>>,
}

fn shorten(text: &str) -> String {
    text.chars().take(300).collect()
}

fn from_sqlite(error: rusqlite::Error) -> DbError {
    if let rusqlite::Error::SqliteFailure(failure, message) = &error {
        if failure.code == ErrorCode::DatabaseBusy || failure.code == ErrorCode::DatabaseLocked {
            return DbError::Busy;
        }
        if let Some(text) = message {
            return DbError::Sql(shorten(text));
        }
    }
    DbError::Sql(shorten(&error.to_string()))
}

fn from_cipher(error: CipherError) -> DbError {
    match error {
        CipherError::KeyInvalid => DbError::KeyInvalid,
        CipherError::CipherUnavailable => DbError::CipherUnavailable,
        CipherError::WrongKey => DbError::WrongKey,
        CipherError::Database => DbError::OpenFailed,
    }
}

impl Database {
    pub fn new(key_source: Box<dyn KeySource>) -> Database {
        Database { key_source, connection: Mutex::new(None) }
    }

    pub fn is_open(&self) -> bool {
        match self.connection.lock() {
            Ok(guard) => guard.is_some(),
            Err(_) => false,
        }
    }

    /// Opens `sis-pharma.db` inside `dir` (the folder is created if missing) and returns the SQLCipher version of this program.
    /// A failed open leaves nothing open. Refuses if a database is already open.
    pub fn open(&self, dir: &Path) -> Result<String, DbError> {
        let mut guard = self.connection.lock().map_err(|_| DbError::Internal)?;
        if guard.is_some() {
            return Err(DbError::AlreadyOpen);
        }
        let path = dir.join(DATABASE_FILE);
        let key = self.key_source.key_for(&path)?;
        if key.bytes().all(|b| b == b'0') {
            return Err(DbError::KeyInvalid); // an empty or all-zero key is a bug in the key source, never a real key
        }
        std::fs::create_dir_all(dir).map_err(|_| DbError::OpenFailed)?;
        let connection = open_encrypted(&path, &key).map_err(from_cipher)?;
        let version = cipher_version(&connection).ok_or(DbError::CipherUnavailable)?;
        *guard = Some(connection);
        Ok(version)
    }

    fn with_connection<T>(&self, work: impl FnOnce(&Connection) -> Result<T, DbError>) -> Result<T, DbError> {
        let guard = self.connection.lock().map_err(|_| DbError::Internal)?;
        match guard.as_ref() {
            Some(connection) => work(connection),
            None => Err(DbError::NotOpen),
        }
    }

    /// Runs one or more statements that return nothing to the caller (schema, PRAGMA, BEGIN, COMMIT, ROLLBACK). No parameters.
    pub fn exec(&self, sql: &str) -> Result<(), DbError> {
        check_sql(sql)?;
        self.with_connection(|connection| connection.execute_batch(sql).map_err(from_sqlite))
    }

    /// Runs one statement and returns every row as an object `{ column: value }`.
    pub fn query(&self, sql: &str, params: &[Value]) -> Result<Vec<Map<String, Value>>, DbError> {
        check_sql(sql)?;
        let bound = params.iter().map(param_of).collect::<Result<Vec<_>, DbError>>()?;
        self.with_connection(|connection| {
            let mut statement = connection.prepare(sql).map_err(from_sqlite)?;
            let names: Vec<String> = statement.column_names().iter().map(|name| name.to_string()).collect();
            for (index, name) in names.iter().enumerate() {
                if names[..index].contains(name) {
                    return Err(DbError::DuplicateColumn);
                }
            }
            let mut rows = statement.query(params_from_iter(bound.iter())).map_err(from_sqlite)?;
            let mut result: Vec<Map<String, Value>> = Vec::new();
            while let Some(row) = rows.next().map_err(from_sqlite)? {
                let mut object = Map::new();
                for (index, name) in names.iter().enumerate() {
                    let cell = row.get_ref(index).map_err(from_sqlite)?;
                    object.insert(name.clone(), json_of(cell)?);
                }
                result.push(object);
            }
            Ok(result)
        })
    }

    /// Runs one statement that changes data and returns how many rows it changed.
    pub fn run(&self, sql: &str, params: &[Value]) -> Result<u64, DbError> {
        check_sql(sql)?;
        let bound = params.iter().map(param_of).collect::<Result<Vec<_>, DbError>>()?;
        self.with_connection(|connection| {
            let changes = connection.execute(sql, params_from_iter(bound.iter())).map_err(from_sqlite)?;
            Ok(changes as u64)
        })
    }

    /// Closes the database (this also folds the WAL file into the main file). Closing when nothing is open is not an error.
    pub fn close(&self) -> Result<(), DbError> {
        let mut guard = self.connection.lock().map_err(|_| DbError::Internal)?;
        match guard.take() {
            Some(connection) => connection.close().map_err(|_| DbError::Internal),
            None => Ok(()),
        }
    }
}
