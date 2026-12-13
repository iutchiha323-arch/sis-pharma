// Task 3.18.4.2. The rules of the secrets the page may keep (session token, audit key, audit checkpoints), on any system: an in-memory store
// stands in for Windows Credential Manager. The real Credential Manager is tested in `windows_secrets.rs` (Windows only).
// The values below are made-up test values with the right shape. No test prints a value.
use sis_windows_keystore::{credential_account, is_valid_value, kind_of, NamedSecretStore, NoNamedStore, SecretError, SecretKind, SecretVault, StoreError};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

const KEY_A: &str = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20";
const KEY_B: &str = "f1e2d3c4b5a69788796a5b4c3d2e1f00ffeeddccbbaa99887766554433221100";
const TOKEN_A: &str = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE"; // 43 characters
const TOKEN_B: &str = "zYxWvUtSrQpOnMlKjIhGfEdCbA9876543210-_zYxWv"; // 43 characters
const HMAC: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const SESSION: &str = "sis.session";
const AUDIT_KEY: &str = "auditkey.sis-pharma.db";
const CHECKPOINT: &str = "auditcp.sis-pharma.db.pharmacy-1";

/// An in-memory named store that tests can look into after it was handed to a vault (clones share the same values).
#[derive(Clone)]
struct Memory {
    values: Arc<Mutex<HashMap<String, String>>>,
    calls: Arc<AtomicUsize>,
    fail_reads: Arc<AtomicBool>,
    fail_writes: Arc<AtomicBool>,
    fail_removes: Arc<AtomicBool>,
    lose_writes: Arc<AtomicBool>,
}

impl Memory {
    fn new() -> Memory {
        Memory {
            values: Arc::new(Mutex::new(HashMap::new())),
            calls: Arc::new(AtomicUsize::new(0)),
            fail_reads: Arc::new(AtomicBool::new(false)),
            fail_writes: Arc::new(AtomicBool::new(false)),
            fail_removes: Arc::new(AtomicBool::new(false)),
            lose_writes: Arc::new(AtomicBool::new(false)),
        }
    }

    fn holding(name: &str, value: &str) -> Memory {
        let memory = Memory::new();
        memory.values.lock().unwrap().insert(name.to_string(), value.to_string());
        memory
    }

    fn vault(&self) -> SecretVault {
        SecretVault::new(Box::new(self.clone()))
    }

    fn current(&self, name: &str) -> Option<String> {
        self.values.lock().unwrap().get(name).cloned()
    }

    fn count(&self) -> usize {
        self.values.lock().unwrap().len()
    }

    fn calls(&self) -> usize {
        self.calls.load(Ordering::SeqCst)
    }
}

impl NamedSecretStore for Memory {
    fn read(&self, name: &str) -> Result<Option<String>, StoreError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        if self.fail_reads.load(Ordering::SeqCst) {
            return Err(StoreError);
        }
        Ok(self.values.lock().unwrap().get(name).cloned())
    }

    fn write(&self, name: &str, value: &str) -> Result<(), StoreError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        if self.fail_writes.load(Ordering::SeqCst) {
            return Err(StoreError);
        }
        if !self.lose_writes.load(Ordering::SeqCst) {
            self.values.lock().unwrap().insert(name.to_string(), value.to_string());
        }
        Ok(())
    }

    fn remove(&self, name: &str) -> Result<(), StoreError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        if self.fail_removes.load(Ordering::SeqCst) {
            return Err(StoreError);
        }
        self.values.lock().unwrap().remove(name);
        Ok(())
    }
}

fn checkpoint(seq: &str) -> String {
    format!("{seq}:{HMAC}")
}

// ---------------------------------------------------------------- the session token

#[test]
fn a_session_token_is_written_read_back_and_read_again() {
    let memory = Memory::new();
    let vault = memory.vault();
    assert_eq!(vault.get(SESSION), Ok(None));
    assert_eq!(vault.set(SESSION, TOKEN_A), Ok(()));
    assert_eq!(vault.get(SESSION), Ok(Some(TOKEN_A.to_string())));
    assert_eq!(memory.current(SESSION), Some(TOKEN_A.to_string()));
}

#[test]
fn a_session_token_is_replaced_by_the_next_sign_in() {
    let memory = Memory::new();
    let vault = memory.vault();
    vault.set(SESSION, TOKEN_A).unwrap();
    assert_eq!(vault.set(SESSION, TOKEN_B), Ok(()));
    assert_eq!(vault.get(SESSION), Ok(Some(TOKEN_B.to_string())));
}

#[test]
fn a_session_token_is_deleted_and_deleting_nothing_is_not_an_error() {
    let memory = Memory::new();
    let vault = memory.vault();
    vault.set(SESSION, TOKEN_A).unwrap();
    assert_eq!(vault.delete(SESSION), Ok(()));
    assert_eq!(vault.get(SESSION), Ok(None));
    assert_eq!(vault.delete(SESSION), Ok(()));
}

#[test]
fn a_token_of_the_wrong_format_is_refused_before_the_store_is_touched() {
    let memory = Memory::new();
    let vault = memory.vault();
    let too_short = &TOKEN_A[..42];
    let too_long = format!("{TOKEN_A}A");
    let bad_character = format!("{}+", &TOKEN_A[..42]);
    let with_space = format!("{} ", &TOKEN_A[..42]);
    let with_newline = format!("{}\n", &TOKEN_A[..42]);
    for value in ["", too_short, too_long.as_str(), bad_character.as_str(), with_space.as_str(), with_newline.as_str(), KEY_A] {
        assert_eq!(vault.set(SESSION, value), Err(SecretError::InvalidValue), "value of length {}", value.len());
    }
    assert_eq!(memory.calls(), 0, "the store was never asked");
    assert_eq!(memory.count(), 0);
}

// ---------------------------------------------------------------- the audit key

#[test]
fn an_audit_key_is_written_once_and_the_same_value_again_is_fine() {
    let memory = Memory::new();
    let vault = memory.vault();
    assert_eq!(vault.set(AUDIT_KEY, KEY_A), Ok(()));
    assert_eq!(vault.set(AUDIT_KEY, KEY_A), Ok(()));
    assert_eq!(vault.get(AUDIT_KEY), Ok(Some(KEY_A.to_string())));
}

#[test]
fn an_audit_key_is_never_replaced_by_another_value() {
    let memory = Memory::new();
    let vault = memory.vault();
    vault.set(AUDIT_KEY, KEY_A).unwrap();
    assert_eq!(vault.set(AUDIT_KEY, KEY_B), Err(SecretError::AlreadyExists));
    assert_eq!(memory.current(AUDIT_KEY), Some(KEY_A.to_string()), "the first key is still there");
}

#[test]
fn a_damaged_stored_audit_key_is_never_overwritten_and_never_returned() {
    let memory = Memory::holding(AUDIT_KEY, "DAMAGED-VALUE");
    let vault = memory.vault();
    assert_eq!(vault.set(AUDIT_KEY, KEY_A), Err(SecretError::AlreadyExists));
    assert_eq!(vault.get(AUDIT_KEY), Err(SecretError::InvalidValue));
    assert_eq!(memory.current(AUDIT_KEY), Some("DAMAGED-VALUE".to_string()));
}

#[test]
fn an_audit_key_is_never_deleted() {
    let memory = Memory::new();
    let vault = memory.vault();
    vault.set(AUDIT_KEY, KEY_A).unwrap();
    let calls_before = memory.calls();
    assert_eq!(vault.delete(AUDIT_KEY), Err(SecretError::NotAllowed));
    assert_eq!(memory.calls(), calls_before, "the store was not asked to remove anything");
    assert_eq!(memory.current(AUDIT_KEY), Some(KEY_A.to_string()));
}

#[test]
fn an_audit_key_must_be_64_lowercase_hex_and_not_all_zeros() {
    let memory = Memory::new();
    let vault = memory.vault();
    let upper = KEY_A.to_uppercase();
    let zeros = "0".repeat(64);
    let short = &KEY_A[..63];
    let long = format!("{KEY_A}0");
    let not_hex = format!("{}g", &KEY_A[..63]);
    for value in ["", short, long.as_str(), upper.as_str(), zeros.as_str(), not_hex.as_str(), TOKEN_A] {
        assert_eq!(vault.set(AUDIT_KEY, value), Err(SecretError::InvalidValue), "value of length {}", value.len());
    }
    assert_eq!(memory.calls(), 0);
}

#[test]
fn two_writers_of_different_audit_keys_leave_exactly_one_winner() {
    let memory = Memory::new();
    let vault = Arc::new(memory.vault());
    let mut handles = Vec::new();
    for index in 0..8 {
        let vault = Arc::clone(&vault);
        handles.push(std::thread::spawn(move || vault.set(AUDIT_KEY, if index % 2 == 0 { KEY_A } else { KEY_B })));
    }
    let results: Vec<Result<(), SecretError>> = handles.into_iter().map(|h| h.join().unwrap()).collect();
    let winner = memory.current(AUDIT_KEY).expect("one key is stored");
    for (index, result) in results.iter().enumerate() {
        let value = if index % 2 == 0 { KEY_A } else { KEY_B };
        if value == winner {
            assert_eq!(*result, Ok(()), "writer {index} wrote the winning value");
        } else {
            assert_eq!(*result, Err(SecretError::AlreadyExists), "writer {index} lost");
        }
    }
}

// ---------------------------------------------------------------- the audit checkpoint

#[test]
fn a_checkpoint_is_written_replaced_and_deleted() {
    let memory = Memory::new();
    let vault = memory.vault();
    let first = checkpoint("1");
    let second = checkpoint("42");
    assert_eq!(vault.set(CHECKPOINT, &first), Ok(()));
    assert_eq!(vault.get(CHECKPOINT), Ok(Some(first.clone())));
    assert_eq!(vault.set(CHECKPOINT, &second), Ok(()));
    assert_eq!(vault.get(CHECKPOINT), Ok(Some(second)));
    assert_eq!(vault.delete(CHECKPOINT), Ok(()));
    assert_eq!(vault.get(CHECKPOINT), Ok(None));
}

#[test]
fn a_checkpoint_has_the_format_seq_colon_hmac() {
    let memory = Memory::new();
    let vault = memory.vault();
    let largest = checkpoint("9007199254740991");
    assert_eq!(vault.set(CHECKPOINT, &largest), Ok(()));
    let too_large = checkpoint("9007199254740992");
    let seventeen_digits = checkpoint("10000000000000000");
    let zero = checkpoint("0");
    let leading_zero = checkpoint("01");
    let negative = checkpoint("-1");
    let no_seq = format!(":{HMAC}");
    let upper = format!("1:{}", HMAC.to_uppercase());
    let short = format!("1:{}", &HMAC[..63]);
    let two_colons = format!("1:{HMAC}:1");
    let newline = format!("{}\n", checkpoint("1"));
    for value in [too_large.as_str(), seventeen_digits.as_str(), zero.as_str(), leading_zero.as_str(), negative.as_str(), no_seq.as_str(), upper.as_str(), short.as_str(), two_colons.as_str(), newline.as_str(), HMAC, ""] {
        assert_eq!(vault.set(CHECKPOINT, value), Err(SecretError::InvalidValue), "value of length {}", value.len());
    }
    assert_eq!(vault.get(CHECKPOINT), Ok(Some(largest)), "the refused values changed nothing");
}

#[test]
fn a_database_name_with_dots_is_split_at_the_last_dot_for_a_checkpoint() {
    assert_eq!(kind_of("auditcp.sis.pharma.db.pharmacy-1"), Ok(SecretKind::AuditCheckpoint));
    assert_eq!(kind_of("auditcp.a.b"), Ok(SecretKind::AuditCheckpoint));
    assert_eq!(kind_of("auditcp.db.pharma.cy"), Ok(SecretKind::AuditCheckpoint), "database `db.pharma`, pharmacy `cy`: a valid name by shape");
    assert_eq!(kind_of("auditcp.sis-pharma.db"), Ok(SecretKind::AuditCheckpoint), "database `sis-pharma`, pharmacy `db`: the split is only by shape");
}

// ---------------------------------------------------------------- the database key is out of reach

#[test]
fn the_database_key_can_never_be_named_by_the_page_and_the_store_is_never_asked() {
    let memory = Memory::holding("dbkey.sis-pharma.db", KEY_A);
    let vault = memory.vault();
    for name in ["dbkey.sis-pharma.db", "dbkey.x", "dbkey.", "dbkey.../bad name"] {
        assert_eq!(vault.get(name), Err(SecretError::NotAllowed), "{name}");
        assert_eq!(vault.set(name, KEY_B), Err(SecretError::NotAllowed), "{name}");
        assert_eq!(vault.delete(name), Err(SecretError::NotAllowed), "{name}");
    }
    assert_eq!(memory.calls(), 0, "the store was never asked");
    assert_eq!(memory.current("dbkey.sis-pharma.db"), Some(KEY_A.to_string()));
}

#[test]
fn the_credential_of_the_database_key_is_not_a_name_the_page_can_use() {
    // The Windows account of the database key (3.18.3) is `database-key-v1`; named secrets have their own prefix, so they can never be the same credential.
    let memory = Memory::new();
    let vault = memory.vault();
    for name in ["database-key-v1", "secret-v1.sis.session", "SIS PHARMA", "sis.session.extra", "Sis.Session"] {
        assert_eq!(vault.get(name), Err(SecretError::InvalidName), "{name}");
        assert_eq!(vault.set(name, TOKEN_A), Err(SecretError::InvalidName), "{name}");
        assert_eq!(vault.delete(name), Err(SecretError::InvalidName), "{name}");
    }
    assert_eq!(memory.calls(), 0);
    assert_eq!(credential_account("sis.session"), "secret-v1.sis.session");
    assert_ne!(credential_account("sis.session"), "database-key-v1");
}

// ---------------------------------------------------------------- bad names

#[test]
fn bad_names_are_refused_before_the_store_is_touched() {
    let memory = Memory::new();
    let vault = memory.vault();
    let long_database = format!("auditkey.{}", "a".repeat(91));
    let long_pharmacy = format!("auditcp.db.{}", "a".repeat(65));
    let names = [
        "", " ", "sis.session ", " sis.session", "sis.sessio", "auditkey", "auditkey.", "auditkey.a b", "auditkey.a/b", "auditkey.a\\b",
        "auditkey.a'b", "auditkey.\u{0627}\u{062d}\u{0645}\u{062f}", "auditkey.a\0b", "auditcp.", "auditcp.db", "auditcp.db.", "auditcp..pharmacy",
        "auditcp.db.pharma_cy", "auditcp.db.pharma cy", "../sis.session", "auditkey.../x", long_database.as_str(), long_pharmacy.as_str(),
    ];
    for name in names {
        assert_eq!(vault.get(name), Err(SecretError::InvalidName), "{name:?}");
        assert_eq!(vault.set(name, TOKEN_A), Err(SecretError::InvalidName), "{name:?}");
        assert_eq!(vault.delete(name), Err(SecretError::InvalidName), "{name:?}");
    }
    assert_eq!(memory.calls(), 0);
}

#[test]
fn the_longest_allowed_names_work() {
    let key_name = format!("auditkey.{}", "a".repeat(90));
    let cp_name = format!("auditcp.{}.{}", "a".repeat(90), "b".repeat(64));
    assert_eq!(kind_of(&key_name), Ok(SecretKind::AuditKey));
    assert_eq!(kind_of(&cp_name), Ok(SecretKind::AuditCheckpoint));
    let memory = Memory::new();
    let vault = memory.vault();
    assert_eq!(vault.set(&key_name, KEY_A), Ok(()));
    assert_eq!(vault.set(&cp_name, &checkpoint("7")), Ok(()));
}

#[test]
fn each_kind_accepts_only_its_own_value_format() {
    assert!(is_valid_value(SecretKind::SessionToken, TOKEN_A));
    assert!(!is_valid_value(SecretKind::SessionToken, KEY_A));
    assert!(is_valid_value(SecretKind::AuditKey, KEY_A));
    assert!(!is_valid_value(SecretKind::AuditKey, TOKEN_A));
    assert!(is_valid_value(SecretKind::AuditCheckpoint, &checkpoint("1")));
    assert!(!is_valid_value(SecretKind::AuditCheckpoint, KEY_A));
    assert_eq!(SecretVault::new(Box::new(Memory::new())).set(SESSION, KEY_A), Err(SecretError::InvalidValue), "a key is not a token");
    assert_eq!(SecretVault::new(Box::new(Memory::new())).set(AUDIT_KEY, TOKEN_A), Err(SecretError::InvalidValue), "a token is not a key");
}

// ---------------------------------------------------------------- failures

#[test]
fn a_damaged_stored_token_is_not_returned_and_is_not_replaced_by_get() {
    let memory = Memory::holding(SESSION, "damaged");
    let vault = memory.vault();
    assert_eq!(vault.get(SESSION), Err(SecretError::InvalidValue));
    assert_eq!(memory.current(SESSION), Some("damaged".to_string()), "reading does not change anything");
    // Signing in again replaces it; so does deleting it.
    assert_eq!(vault.set(SESSION, TOKEN_A), Ok(()));
    assert_eq!(vault.get(SESSION), Ok(Some(TOKEN_A.to_string())));
}

#[test]
fn a_store_that_cannot_be_read_is_store_failed_for_get_and_set() {
    let memory = Memory::new();
    let vault = memory.vault();
    memory.fail_reads.store(true, Ordering::SeqCst);
    assert_eq!(vault.get(SESSION), Err(SecretError::StoreFailed));
    assert_eq!(vault.set(AUDIT_KEY, KEY_A), Err(SecretError::StoreFailed), "the audit key cannot be checked, so it is not written");
    assert_eq!(memory.count(), 0);
    // A session token is written without a first read, but its read-back fails.
    assert_eq!(vault.set(SESSION, TOKEN_A), Err(SecretError::StoreFailed));
}

#[test]
fn a_store_that_cannot_write_is_store_failed_and_keeps_nothing() {
    let memory = Memory::new();
    let vault = memory.vault();
    memory.fail_writes.store(true, Ordering::SeqCst);
    assert_eq!(vault.set(SESSION, TOKEN_A), Err(SecretError::StoreFailed));
    assert_eq!(vault.set(AUDIT_KEY, KEY_A), Err(SecretError::StoreFailed));
    assert_eq!(memory.count(), 0);
}

#[test]
fn a_store_that_cannot_remove_is_store_failed() {
    let memory = Memory::new();
    let vault = memory.vault();
    vault.set(SESSION, TOKEN_A).unwrap();
    memory.fail_removes.store(true, Ordering::SeqCst);
    assert_eq!(vault.delete(SESSION), Err(SecretError::StoreFailed));
    assert_eq!(memory.current(SESSION), Some(TOKEN_A.to_string()));
}

#[test]
fn a_store_that_says_done_and_keeps_nothing_is_readback_mismatch() {
    let memory = Memory::new();
    let vault = memory.vault();
    memory.lose_writes.store(true, Ordering::SeqCst);
    assert_eq!(vault.set(SESSION, TOKEN_A), Err(SecretError::ReadbackMismatch));
    assert_eq!(vault.set(AUDIT_KEY, KEY_A), Err(SecretError::ReadbackMismatch));
    assert_eq!(vault.set(CHECKPOINT, &checkpoint("3")), Err(SecretError::ReadbackMismatch));
}

#[test]
fn the_store_that_refuses_everything_gives_store_failed_for_every_call() {
    let vault = SecretVault::new(Box::new(NoNamedStore));
    assert_eq!(vault.get(SESSION), Err(SecretError::StoreFailed));
    assert_eq!(vault.set(SESSION, TOKEN_A), Err(SecretError::StoreFailed));
    assert_eq!(vault.delete(SESSION), Err(SecretError::StoreFailed));
    assert_eq!(vault.set(AUDIT_KEY, KEY_A), Err(SecretError::StoreFailed));
}

#[test]
fn errors_have_fixed_codes_and_fixed_text_and_never_show_a_value_or_a_name() {
    let all = [
        (SecretError::InvalidName, "invalid_name"),
        (SecretError::InvalidValue, "invalid_value"),
        (SecretError::StoreFailed, "store_failed"),
        (SecretError::ReadbackMismatch, "readback_mismatch"),
        (SecretError::AlreadyExists, "already_exists"),
        (SecretError::NotAllowed, "not_allowed"),
    ];
    for (error, code) in all {
        assert_eq!(error.code(), code);
        assert_eq!(error.message(), format!("secret store error: {code}"));
    }
    // Real failures, with real-looking values around: nothing of the value or the name is in the error.
    let memory = Memory::holding(AUDIT_KEY, KEY_A);
    let vault = memory.vault();
    let mut texts = Vec::new();
    for error in [
        vault.set(AUDIT_KEY, KEY_B).unwrap_err(),
        vault.set(SESSION, KEY_B).unwrap_err(),
        vault.delete(AUDIT_KEY).unwrap_err(),
        vault.get("dbkey.sis-pharma.db").unwrap_err(),
        vault.get("auditkey.bad name").unwrap_err(),
    ] {
        texts.push(format!("{error:?}"));
        texts.push(error.message());
    }
    for text in texts {
        for secret in [KEY_A, KEY_B, TOKEN_A, "sis-pharma", "auditkey", "dbkey", "bad name"] {
            assert!(!text.contains(secret), "an error text contains {secret:?}");
        }
    }
}
