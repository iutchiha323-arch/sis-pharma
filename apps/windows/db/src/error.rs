//! The errors of the database layer. Each has a fixed code. The message of every error except `Sql` is fixed text.
//! Nothing here ever holds a key, a file path, a row value or the text of the statement.
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DbError {
    /// No database is open (never opened, or already closed).
    NotOpen,
    /// A database is already open; close it first.
    AlreadyOpen,
    /// There is no key store in this program (any system but Windows). On Windows the key store is Credential Manager (task 3.18.3).
    KeyStoreNotReady,
    /// The database file has data but its key is not in the key store. No new key is made: that would not open the data and would hide the loss.
    KeyMissing,
    /// The key store could not be read or written, or the random source failed. Nothing was created.
    KeyStoreFailed,
    /// The key is not 64 lowercase hex characters, or it is all zeros.
    KeyInvalid,
    /// SQLCipher is not really in this program: the file would have been plain text.
    CipherUnavailable,
    /// The key does not open this file.
    WrongKey,
    /// The folder or the file could not be opened or created.
    OpenFailed,
    /// The statement uses something the page may never do (see `guard.rs`).
    ForbiddenStatement,
    /// A parameter is not a string, a finite number that fits, or null.
    InvalidParameter,
    /// A result value cannot be given to the page without loss (a blob, or an integer beyond 2^53 - 1).
    UnsupportedValue,
    /// Two result columns have the same name; an object would silently lose one of them.
    DuplicateColumn,
    /// The database is locked by another connection.
    Busy,
    /// SQLite refused the statement. The text is SQLite's own message, cut to 300 characters. SQLite never puts row values in it
    /// ("UNIQUE constraint failed: users.username", or the text of a RAISE in one of our triggers).
    Sql(String),
    /// A lock was poisoned or a close failed. Nothing to show the person.
    Internal,
}

impl DbError {
    pub fn code(&self) -> &'static str {
        match self {
            DbError::NotOpen => "not_open",
            DbError::AlreadyOpen => "already_open",
            DbError::KeyStoreNotReady => "key_store_not_ready",
            DbError::KeyMissing => "key_missing",
            DbError::KeyStoreFailed => "key_store_failed",
            DbError::KeyInvalid => "key_invalid",
            DbError::CipherUnavailable => "cipher_unavailable",
            DbError::WrongKey => "wrong_key",
            DbError::OpenFailed => "open_failed",
            DbError::ForbiddenStatement => "forbidden_statement",
            DbError::InvalidParameter => "invalid_parameter",
            DbError::UnsupportedValue => "unsupported_value",
            DbError::DuplicateColumn => "duplicate_column",
            DbError::Busy => "busy",
            DbError::Sql(_) => "sql",
            DbError::Internal => "internal",
        }
    }

    /// The text for the page. `@sis/db` reads constraint names and rule names from it (`toStorageError`), so SQLite's own text is kept for `Sql`
    /// and `Busy` says "database is locked" like SQLite does.
    pub fn message(&self) -> String {
        match self {
            DbError::Sql(text) => text.clone(),
            DbError::Busy => "database is locked".to_string(),
            other => format!("database error: {}", other.code()),
        }
    }
}

impl fmt::Display for DbError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message())
    }
}

impl std::error::Error for DbError {}
