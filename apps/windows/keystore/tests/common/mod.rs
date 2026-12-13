// Helpers shared by the test files of task 3.18.3. Not part of the program: nothing here is compiled into it.
#![allow(dead_code)]
use sis_windows_keystore::{SecretStore, StoreError};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// An in-memory store that tests can look into after it was handed to a key source (clones share the same value).
#[derive(Clone)]
pub struct Shared {
    value: Arc<Mutex<Option<String>>>,
    fail_reads: Arc<AtomicBool>,
    fail_writes: Arc<AtomicBool>,
    lose_writes: Arc<AtomicBool>,
}

impl Shared {
    pub fn new() -> Shared {
        Shared {
            value: Arc::new(Mutex::new(None)),
            fail_reads: Arc::new(AtomicBool::new(false)),
            fail_writes: Arc::new(AtomicBool::new(false)),
            lose_writes: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn holding(text: &str) -> Shared {
        let store = Shared::new();
        *store.value.lock().unwrap() = Some(text.to_string());
        store
    }

    /// What is stored right now, whatever the failure switches say.
    pub fn current(&self) -> Option<String> {
        self.value.lock().unwrap().clone()
    }

    pub fn fail_reads(&self, on: bool) {
        self.fail_reads.store(on, Ordering::SeqCst);
    }

    pub fn fail_writes(&self, on: bool) {
        self.fail_writes.store(on, Ordering::SeqCst);
    }

    /// A store that says "done" to a write and keeps nothing.
    pub fn lose_writes(&self, on: bool) {
        self.lose_writes.store(on, Ordering::SeqCst);
    }
}

impl SecretStore for Shared {
    fn read(&self) -> Result<Option<String>, StoreError> {
        if self.fail_reads.load(Ordering::SeqCst) {
            return Err(StoreError);
        }
        Ok(self.value.lock().unwrap().clone())
    }

    fn write(&self, value: &str) -> Result<(), StoreError> {
        if self.fail_writes.load(Ordering::SeqCst) {
            return Err(StoreError);
        }
        if !self.lose_writes.load(Ordering::SeqCst) {
            *self.value.lock().unwrap() = Some(value.to_string());
        }
        Ok(())
    }

    fn remove(&self) -> Result<(), StoreError> {
        *self.value.lock().unwrap() = None;
        Ok(())
    }
}

/// A fresh empty folder for one test.
pub fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("sis-windows-keystore-{}-{}", std::process::id(), name));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}
