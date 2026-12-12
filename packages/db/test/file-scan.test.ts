// Task 3.7: the plaintext scan used by the on-device encryption check. Real SQLite files, a real cipher for the encrypted case.
// node:sqlite has no SQLCipher, so these tests prove the SCAN, not the encryption: the encryption itself is proved on the device.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bytesContain, scanForPlaintext, startsWithSqliteHeader } from "../src/file-scan.ts";

const MARKER = "VERIFY-PLAINTEXT-MARKER";
const PROBES = [MARKER, "CREATE TABLE", "pharmacies"];

function plainDatabaseBytes(): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), "sis-scan-"));
  try {
    const file = join(dir, "plain.db");
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE pharmacies (id TEXT PRIMARY KEY, name TEXT NOT NULL)");
    db.prepare("INSERT INTO pharmacies (id, name) VALUES (?, ?)").run("p1", MARKER);
    db.close();
    return new Uint8Array(readFileSync(file));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("a plain SQLite file is caught: header, the stored text and the table name are all found", () => {
  const scan = scanForPlaintext(plainDatabaseBytes(), PROBES);
  assert.equal(scan.sqliteHeader, true);
  assert.deepEqual([...scan.found].sort(), [...PROBES].sort());
});

test("the same file encrypted with a real cipher shows nothing readable and no header", () => {
  const plain = plainDatabaseBytes();
  const c = createCipheriv("aes-256-ctr", randomBytes(32), randomBytes(16));
  const encrypted = new Uint8Array(Buffer.concat([c.update(plain), c.final()]));
  assert.equal(encrypted.length, plain.length);
  const scan = scanForPlaintext(encrypted, PROBES);
  assert.equal(scan.sqliteHeader, false);
  assert.deepEqual(scan.found, []);
});

test("random bytes of a realistic size are clean", () => {
  const scan = scanForPlaintext(new Uint8Array(randomBytes(2 * 1024 * 1024)), PROBES);
  assert.equal(scan.sqliteHeader, false);
  assert.deepEqual(scan.found, []);
});

test("bytesContain finds text at the very start, the very end, and after a near miss", () => {
  const t = new TextEncoder();
  assert.equal(bytesContain(t.encode("MARKER...."), "MARKER"), true);
  assert.equal(bytesContain(t.encode("....MARKER"), "MARKER"), true);
  assert.equal(bytesContain(t.encode("MARKMARKER"), "MARKER"), true);
  assert.equal(bytesContain(t.encode("MARKE"), "MARKER"), false);
  assert.equal(bytesContain(t.encode("MARKEMARKE"), "MARKER"), false);
  assert.equal(bytesContain(new Uint8Array(0), "A"), false);
});

test("bytesContain refuses an empty or non-ASCII probe, so a wrong probe cannot pass by accident", () => {
  assert.throws(() => bytesContain(new Uint8Array(4), ""), RangeError);
  assert.throws(() => bytesContain(new Uint8Array(4), "صيدلية"), RangeError);
});

test("startsWithSqliteHeader needs all 16 bytes, including the final zero byte", () => {
  const t = new TextEncoder();
  assert.equal(startsWithSqliteHeader(t.encode("SQLite format 3\u0000rest")), true);
  assert.equal(startsWithSqliteHeader(t.encode("SQLite format 3")), false);
  assert.equal(startsWithSqliteHeader(t.encode("SQLite format 4\u0000")), false);
  assert.equal(startsWithSqliteHeader(new Uint8Array(0)), false);
});
