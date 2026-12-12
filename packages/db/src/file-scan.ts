// Looks for readable text inside the bytes of a database file (task 3.7). Pure: no file access, no React Native.
// An encrypted SQLCipher file looks like random bytes: it has no SQLite header and none of the words a plain SQLite file always
// holds (the names of its tables, the text that was stored). The device check writes a known marker, closes the database,
// reads the file back and looks for those words; finding any of them means the file is NOT encrypted.
// Limit, said plainly: this proves that THESE words are not readable in THESE files at the moment of the check. It is not a
// proof that every byte is encrypted, and it does not see memory, logs or backups.

export const SQLITE_HEADER = "SQLite format 3\u0000";

export interface PlaintextScan {
  /** The file starts with the 16-byte header every plain SQLite file has. */
  readonly sqliteHeader: boolean;
  /** Which of the given words were found as readable ASCII text. */
  readonly found: readonly string[];
}

/** True when the ASCII text is in the bytes. Throws for text outside ASCII, so a wrong probe cannot pass by accident. */
export function bytesContain(bytes: Uint8Array, text: string): boolean {
  if (text.length === 0) throw new RangeError("empty text");
  const needle = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c > 127) throw new RangeError("text must be ASCII");
    needle[i] = c;
  }
  const last = bytes.length - needle.length;
  const first = needle[0]!;
  for (let i = 0; i <= last; i++) {
    if (bytes[i] !== first) continue;
    let j = 1;
    while (j < needle.length && bytes[i + j] === needle[j]) j++;
    if (j === needle.length) return true;
  }
  return false;
}

export function startsWithSqliteHeader(bytes: Uint8Array): boolean {
  if (bytes.length < SQLITE_HEADER.length) return false;
  for (let i = 0; i < SQLITE_HEADER.length; i++) if (bytes[i] !== SQLITE_HEADER.charCodeAt(i)) return false;
  return true;
}

export function scanForPlaintext(bytes: Uint8Array, probes: readonly string[]): PlaintextScan {
  return { sqliteHeader: startsWithSqliteHeader(bytes), found: probes.filter((p) => bytesContain(bytes, p)) };
}
