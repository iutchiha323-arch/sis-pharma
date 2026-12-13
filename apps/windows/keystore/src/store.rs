//! The smallest possible store: one secret text, read, written, removed. The store holds ONE secret (the database key), so there is no name here.
//! `StoreError` carries no text on purpose: nothing a store says can reach a log, a window or the page.

/// "The store did not do it." No reason is kept (a reason could name a value).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StoreError;

pub trait SecretStore: Send + Sync {
    /// The stored text, or `None` when nothing is stored.
    fn read(&self) -> Result<Option<String>, StoreError>;
    /// Stores the text, replacing what was there.
    fn write(&self, value: &str) -> Result<(), StoreError>;
    /// Removes the stored text. Removing when nothing is stored is not an error. Only tests use this (the program never deletes its key).
    fn remove(&self) -> Result<(), StoreError>;
}
