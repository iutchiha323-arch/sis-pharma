//! Task 3.18.4.2. The secrets the PAGE may keep on Windows: the session token, the audit key and the audit checkpoints.
//! This is the Rust twin of `packages/db/src/secret-vault.ts`: the same names, the same value formats, the same rules. The page checks first
//! and Rust checks again, so a bug or a hostile script in the page cannot write anything else.
//! Rules (docs/security/SECRETS-INVENTORY.md, section 12):
//! - Allowed names are only `sis.session`, `auditkey.<database>` and `auditcp.<database>.<pharmacy id>`. A name starting `dbkey.` is
//!   `not_allowed`: the database key is made and read by Rust only (3.18.3) and the page can never name it. Any other name is `invalid_name`.
//! - A value of the wrong format is refused before the store is touched (`invalid_value`). A stored value of the wrong format is never
//!   returned and never replaced.
//! - An audit key is written once: the same value again is fine, another value (or a damaged stored one) is `already_exists`, and it is
//!   never deleted (`not_allowed`). The session token and the audit checkpoint are replaced and deleted freely.
//! - A write is read back. Errors carry a fixed code and fixed text: never a value, a name or the store's own message.
use crate::named_store::NamedSecretStore;
use std::sync::Mutex;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecretError {
    /// The name is not one of the three shapes.
    InvalidName,
    /// The value has the wrong format, or the stored value is damaged.
    InvalidValue,
    /// The store could not be read, written or emptied.
    StoreFailed,
    /// What was written is not what reads back.
    ReadbackMismatch,
    /// An audit key exists and is different (or damaged): never replaced.
    AlreadyExists,
    /// A database key name, or deleting an audit key.
    NotAllowed,
}

impl SecretError {
    pub fn code(&self) -> &'static str {
        match self {
            SecretError::InvalidName => "invalid_name",
            SecretError::InvalidValue => "invalid_value",
            SecretError::StoreFailed => "store_failed",
            SecretError::ReadbackMismatch => "readback_mismatch",
            SecretError::AlreadyExists => "already_exists",
            SecretError::NotAllowed => "not_allowed",
        }
    }

    /// Fixed text. It never holds a value, a name or what the store said.
    pub fn message(&self) -> String {
        format!("secret store error: {}", self.code())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecretKind {
    AuditKey,
    AuditCheckpoint,
    SessionToken,
}

/// The largest whole number JavaScript keeps exactly (2^53 - 1): the checkpoint `seq` is read by the page as a number.
const MAX_SAFE_SEQ: u64 = 9_007_199_254_740_991;

fn is_database_name(text: &str) -> bool {
    (1..=90).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-')
}

fn is_pharmacy_id(text: &str) -> bool {
    (1..=64).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn is_lower_hex_64(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Which secret a name is, or why the page may not use it.
pub fn kind_of(name: &str) -> Result<SecretKind, SecretError> {
    if name == "sis.session" {
        return Ok(SecretKind::SessionToken);
    }
    if name.starts_with("dbkey.") {
        return Err(SecretError::NotAllowed);
    }
    if let Some(database) = name.strip_prefix("auditkey.") {
        return if is_database_name(database) { Ok(SecretKind::AuditKey) } else { Err(SecretError::InvalidName) };
    }
    if let Some(rest) = name.strip_prefix("auditcp.") {
        // The database name may hold dots, the pharmacy id may not: the last dot is the split.
        if let Some((database, pharmacy)) = rest.rsplit_once('.') {
            if is_database_name(database) && is_pharmacy_id(pharmacy) {
                return Ok(SecretKind::AuditCheckpoint);
            }
        }
        return Err(SecretError::InvalidName);
    }
    Err(SecretError::InvalidName)
}

/// True when `value` has the exact format of this kind of secret.
pub fn is_valid_value(kind: SecretKind, value: &str) -> bool {
    match kind {
        SecretKind::AuditKey => is_lower_hex_64(value) && !value.bytes().all(|b| b == b'0'),
        SecretKind::SessionToken => value.len() == 43 && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
        SecretKind::AuditCheckpoint => match value.split_once(':') {
            Some((seq, hmac)) => {
                let digits = (1..=16).contains(&seq.len()) && seq.bytes().all(|b| b.is_ascii_digit()) && !seq.starts_with('0');
                digits && is_lower_hex_64(hmac) && seq.parse::<u64>().map(|n| n <= MAX_SAFE_SEQ).unwrap_or(false)
            }
            None => false,
        },
    }
}

fn is_replaceable(kind: SecretKind) -> bool {
    matches!(kind, SecretKind::SessionToken | SecretKind::AuditCheckpoint)
}

pub struct SecretVault {
    store: Box<dyn NamedSecretStore>,
    // One write at a time: "is there an audit key already?" and "write it" must not interleave with another write.
    writing: Mutex<()>,
}

impl SecretVault {
    pub fn new(store: Box<dyn NamedSecretStore>) -> SecretVault {
        SecretVault { store, writing: Mutex::new(()) }
    }

    /// The stored value, or `None`. A stored value of the wrong format is `invalid_value` and is never returned.
    pub fn get(&self, name: &str) -> Result<Option<String>, SecretError> {
        let kind = kind_of(name)?;
        match self.store.read(name) {
            Ok(None) => Ok(None),
            Ok(Some(value)) if is_valid_value(kind, &value) => Ok(Some(value)),
            Ok(Some(_)) => Err(SecretError::InvalidValue),
            Err(_) => Err(SecretError::StoreFailed),
        }
    }

    pub fn set(&self, name: &str, value: &str) -> Result<(), SecretError> {
        let kind = kind_of(name)?;
        if !is_valid_value(kind, value) {
            return Err(SecretError::InvalidValue); // before anything touches the store
        }
        let _one_at_a_time = self.writing.lock().map_err(|_| SecretError::StoreFailed)?;
        if !is_replaceable(kind) {
            match self.store.read(name) {
                Ok(None) => {}
                Ok(Some(existing)) if existing == value => return Ok(()),
                Ok(Some(_)) => return Err(SecretError::AlreadyExists), // also when the stored value is damaged: an unreadable key is never overwritten
                Err(_) => return Err(SecretError::StoreFailed),
            }
        }
        self.store.write(name, value).map_err(|_| SecretError::StoreFailed)?;
        match self.store.read(name) {
            Ok(Some(stored)) if stored == value => Ok(()),
            Ok(_) => Err(SecretError::ReadbackMismatch),
            Err(_) => Err(SecretError::StoreFailed),
        }
    }

    /// Only the session token and the audit checkpoint. Deleting what is not there is not an error.
    pub fn delete(&self, name: &str) -> Result<(), SecretError> {
        let kind = kind_of(name)?;
        if !is_replaceable(kind) {
            return Err(SecretError::NotAllowed);
        }
        let _one_at_a_time = self.writing.lock().map_err(|_| SecretError::StoreFailed)?;
        self.store.remove(name).map_err(|_| SecretError::StoreFailed)
    }
}
