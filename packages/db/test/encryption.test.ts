// Logic tests only. node:sqlite has no SQLCipher: real encryption is verified on the device.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { openEncryptedDriver, type SqlDriver } from "../src/index.ts";

function driver(fakeCipher: boolean, log: string[]): SqlDriver {
  const db = new DatabaseSync(":memory:");
  return {
    exec: async (sql) => { log.push(sql); db.exec(sql); },
    all: async (sql) => fakeCipher && sql === "PRAGMA cipher_version"
      ? [{ cipher_version: "fake" }]
      : db.prepare(sql).all().map((r) => ({ ...r })),
    run: async () => ({ changes: 0 }),
    close: async () => { log.push("close"); db.close(); },
  };
}
function setup(fakeCipher = true, stored: string | null = null, exists = false) {
  const log: string[] = [];
  const state = { key: stored };
  const open = () => openEncryptedDriver({
    connect: async () => driver(fakeCipher, log),
    databaseExists: async () => exists,
    keyStore: { get: async () => state.key, set: async (k) => { state.key = k; } },
    randomBytes: (n) => randomBytes(n),
  });
  return { open, state, log };
}
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;

test("creates a 256-bit key once and reuses it", async () => {
  const s = setup();
  await s.open();
  const first = s.state.key;
  assert.match(first!, /^[0-9a-f]{64}$/);
  await s.open();
  assert.equal(s.state.key, first);
});

test("refuses to run without SQLCipher and closes the connection", async () => {
  const s = setup(false);
  await assert.rejects(s.open(), code("cipher_unavailable"));
  assert.equal(s.log.at(-1), "close");
});

test("never replaces a missing or malformed key", async () => {
  const missing = setup(true, null, true);
  await assert.rejects(missing.open(), code("key_missing"));
  assert.equal(missing.state.key, null);
  await assert.rejects(setup(true, "x'; DROP TABLE a; --").open(), code("key_invalid"));
});
