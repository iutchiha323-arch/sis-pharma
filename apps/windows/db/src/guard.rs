//! What the page may NOT send as SQL. This is a second line of defence, not the first: the page is our own bundle, the Content-Security-Policy
//! keeps other scripts out, and the page never holds the key or a file path. The guard exists so that a bug or an injected string in the page
//! cannot ask SQLite to do the three things that would break the encryption promise:
//! - change or reveal the key or the cipher settings (`PRAGMA key`, `rekey`, `cipher_*`, `kdf_iter`, `sqlcipher_export`);
//! - write data outside the encrypted file (`ATTACH`, `VACUUM ... INTO`);
//! - load code (`load_extension`).
//! The check reads the SQL as words: text inside quotes and comments is skipped, so `SELECT 'attach'` and a column named `key` are fine.
//! A quoted PRAGMA name (`PRAGMA 'key'`, `PRAGMA [key]`) is read as the name it is. It refuses too much rather than too little.
use crate::error::DbError;

/// A quoted word is kept with this mark in front, so it can be read as a PRAGMA name but never matches a keyword.
const QUOTED: char = '\'';

fn words_of(sql: &str) -> Vec<String> {
    let chars: Vec<char> = sql.chars().collect();
    let mut words: Vec<String> = Vec::new();
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if c == '-' && i + 1 < chars.len() && chars[i + 1] == '-' {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
        } else if c == '/' && i + 1 < chars.len() && chars[i + 1] == '*' {
            i += 2;
            while i < chars.len() && !(chars[i] == '*' && i + 1 < chars.len() && chars[i + 1] == '/') {
                i += 1;
            }
            i += 2;
        } else if c == '\'' || c == '"' || c == '`' || c == '[' {
            let close = if c == '[' { ']' } else { c };
            i += 1;
            let mut inside = String::new();
            while i < chars.len() {
                if chars[i] == close {
                    if close != ']' && i + 1 < chars.len() && chars[i + 1] == close {
                        inside.push(close);
                        i += 2;
                        continue;
                    }
                    break;
                }
                inside.push(chars[i]);
                i += 1;
            }
            i += 1;
            words.push(format!("{}{}", QUOTED, inside.to_lowercase()));
        } else if c.is_ascii_alphanumeric() || c == '_' || c == '$' {
            let start = i;
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '_' || chars[i] == '$') {
                i += 1;
            }
            let word: String = chars[start..i].iter().collect();
            words.push(word.to_ascii_lowercase());
        } else if c == ';' || c == '.' {
            words.push(c.to_string());
            i += 1;
        } else {
            i += 1;
        }
    }
    words
}

fn pragma_is_forbidden(name: &str) -> bool {
    let name = name.trim_start_matches(QUOTED);
    if name == "cipher_version" {
        return false; // read-only, and the page may show it
    }
    name == "key" || name == "rekey" || name == "hexkey" || name == "kdf_iter" || name.starts_with("cipher")
}

/// Refuses a statement the page may not run. `Ok(())` means only that the guard has nothing against it; SQLite still checks the rest.
pub fn check_sql(sql: &str) -> Result<(), DbError> {
    if sql.contains('\0') {
        return Err(DbError::ForbiddenStatement); // SQLite would stop reading at the NUL; the guard must see what SQLite sees
    }
    let words = words_of(sql);
    for (i, word) in words.iter().enumerate() {
        let w = word.as_str();
        if w == "attach" || w == "load_extension" || w == "sqlcipher_export" {
            return Err(DbError::ForbiddenStatement);
        }
        if w == "vacuum" {
            let into_follows = words[i + 1..].iter().take_while(|x| x.as_str() != ";").any(|x| x.as_str() == "into");
            if into_follows {
                return Err(DbError::ForbiddenStatement);
            }
        }
        if w == "pragma" {
            let mut at = i + 1;
            if words.get(at + 1).map(|x| x.as_str()) == Some(".") {
                at += 2; // PRAGMA schema.name
            }
            if let Some(name) = words.get(at) {
                if pragma_is_forbidden(name) {
                    return Err(DbError::ForbiddenStatement);
                }
            }
        }
    }
    Ok(())
}
