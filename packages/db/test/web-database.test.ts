// Task 3.16.5: opening the local database in a browser (SQLite WASM). A fake browser stands in for the real one, and Node's own SQLite
// stands in for SQLite WASM. What this does NOT prove: that SQLite WASM works in a real browser, or that its file survives a reload.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  WEB_STORAGE_PROBLEMS, WebDatabaseError, holdDatabaseLock, openStorage, openWebDriver, requestPersistentStorage, webEnvironmentOf, webLocksOf,
  webStorageProblems, type SqlDriver, type WebEnvironment, type WebLockManager,
} from "../src/index.ts";

const GOOD: WebEnvironment = { secureContext: true, webAssembly: true, sharedArrayBuffer: true, crossOriginIsolated: true, originPrivateFileSystem: true, locks: true };
const fakeBrowser = () => ({
  isSecureContext: true, crossOriginIsolated: true, WebAssembly: {}, SharedArrayBuffer: function SharedArrayBuffer() {},
  navigator: { storage: { getDirectory: async () => ({}) }, locks: { request: async () => undefined } },
});

/** Web Locks as the browser defines them for `ifAvailable`: a busy name gives the callback null. */
function fakeLocks(): WebLockManager & { held: Set<string> } {
  const held = new Set<string>();
  return {
    held,
    async request(name, _options, callback) {
      if (held.has(name)) return callback(null);
      held.add(name);
      try { return await callback({ name }); } finally { held.delete(name); }
    },
  };
}

function nodeDriver(path = ":memory:", extra: Partial<SqlDriver> = {}): SqlDriver {
  const db = new DatabaseSync(path);
  return {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
    ...extra,
  };
}
const codeOf = async (work: Promise<unknown>): Promise<string | null> => {
  try { await work; return null; } catch (e) { return e instanceof WebDatabaseError ? e.code : `other:${String(e)}`; }
};

test("a browser with everything has no problem; each missing piece is named, in a fixed order", () => {
  assert.deepEqual(webStorageProblems(GOOD), []);
  const flags = { secureContext: "insecure_context", webAssembly: "no_webassembly", sharedArrayBuffer: "no_shared_memory", crossOriginIsolated: "not_isolated", originPrivateFileSystem: "no_file_system", locks: "no_locks" } as const;
  for (const [flag, problem] of Object.entries(flags)) assert.deepEqual(webStorageProblems({ ...GOOD, [flag]: false }), [problem], flag);
  assert.deepEqual(webStorageProblems({ secureContext: false, webAssembly: false, sharedArrayBuffer: false, crossOriginIsolated: false, originPrivateFileSystem: false, locks: false }), [...WEB_STORAGE_PROBLEMS]);
});

test("the environment is read from the globals; anything missing, blocked or odd counts as not available", () => {
  assert.deepEqual(webEnvironmentOf(fakeBrowser()), GOOD);
  for (const nothing of [null, undefined, 5, "x", {}, []]) assert.deepEqual(webStorageProblems(webEnvironmentOf(nothing)), [...WEB_STORAGE_PROBLEMS]);
  const odd = { ...fakeBrowser(), isSecureContext: "true", crossOriginIsolated: 1, WebAssembly: null, SharedArrayBuffer: {}, navigator: { storage: { getDirectory: 1 }, locks: {} } };
  assert.deepEqual(webStorageProblems(webEnvironmentOf(odd)), [...WEB_STORAGE_PROBLEMS]);
  const blocked = { get navigator(): never { throw new Error("blocked"); }, get isSecureContext(): never { throw new Error("blocked"); } };
  assert.deepEqual(webStorageProblems(webEnvironmentOf(blocked)), [...WEB_STORAGE_PROBLEMS]);
  assert.ok(Object.isFrozen(webEnvironmentOf(fakeBrowser())));
});

test("the lock manager is the browser's, or null; it keeps its own `this`", async () => {
  assert.equal(webLocksOf({}), null);
  assert.equal(webLocksOf({ navigator: {} }), null);
  assert.equal(webLocksOf(null), null);
  let self: unknown;
  const locks = { request(this: unknown, _n: string, _o: unknown, cb: (l: unknown) => Promise<void>) { self = this; return cb({}); } };
  const manager = webLocksOf({ navigator: { locks } });
  assert.ok(manager);
  await manager.request("n", { mode: "exclusive", ifAvailable: true }, async () => undefined);
  assert.equal(self, locks);
});

test("one page holds the database: a second one is refused at once, and it can take it after the first lets go", async () => {
  const locks = fakeLocks();
  const first = await holdDatabaseLock(locks, "sis-pharma.db");
  assert.equal(await codeOf(holdDatabaseLock(locks, "sis-pharma.db")), "in_use_elsewhere");
  const other = await holdDatabaseLock(locks, "another.db"); // another database is another lock
  other.release();
  first.release();
  first.release(); // safe twice
  await new Promise((r) => setImmediate(r));
  const again = await holdDatabaseLock(locks, "sis-pharma.db");
  again.release();
  await new Promise((r) => setImmediate(r));
  assert.equal(locks.held.size, 0);
});

test("a lock manager that fails is reported as open_failed; no lock manager is an unsupported browser", async () => {
  const broken: WebLockManager = { request: async () => { throw new Error("SECRET-BROWSER-TEXT"); } };
  const error = await holdDatabaseLock(broken, "sis-pharma.db").catch((e: unknown) => e);
  assert.ok(error instanceof WebDatabaseError);
  assert.equal(error.code, "open_failed");
  assert.ok(!JSON.stringify(error).includes("SECRET") && !error.message.includes("SECRET"));
  const none = await holdDatabaseLock(null, "sis-pharma.db").catch((e: unknown) => e);
  assert.ok(none instanceof WebDatabaseError);
  assert.equal(none.code, "unsupported_environment");
  assert.deepEqual(none.problems, ["no_locks"]);
});

test("a bad database name is refused before anything else", async () => {
  let connects = 0;
  const connect = async () => { connects++; return nodeDriver(); };
  for (const database of ["", ".", "..", ".hidden", "a/b", "a\\b", "a b", "x".repeat(91), "é.db", 5 as unknown as string]) {
    assert.equal(await codeOf(openWebDriver({ database, environment: GOOD, locks: fakeLocks(), connect })), "invalid_name", String(database));
  }
  assert.equal(connects, 0);
});

test("an unsupported browser is refused with what it lacks, and nothing is opened or locked", async () => {
  const locks = fakeLocks();
  let connects = 0;
  const error = await openWebDriver({ database: "sis-pharma.db", environment: { ...GOOD, crossOriginIsolated: false, locks: false }, locks, connect: async () => { connects++; return nodeDriver(); } }).catch((e: unknown) => e);
  assert.ok(error instanceof WebDatabaseError);
  assert.equal(error.code, "unsupported_environment");
  assert.deepEqual(error.problems, ["not_isolated", "no_locks"]);
  assert.equal(connects, 0);
  assert.equal(locks.held.size, 0);
});

test("a database held by another page is not opened", async () => {
  const locks = fakeLocks();
  const driver = await openWebDriver({ database: "sis-pharma.db", environment: GOOD, locks, connect: async () => nodeDriver() });
  let connects = 0;
  const second = openWebDriver({ database: "sis-pharma.db", environment: GOOD, locks, connect: async () => { connects++; return nodeDriver(); } });
  assert.equal(await codeOf(second), "in_use_elsewhere");
  assert.equal(connects, 0);
  await driver.close();
  await new Promise((r) => setImmediate(r));
  const third = await openWebDriver({ database: "sis-pharma.db", environment: GOOD, locks, connect: async () => nodeDriver() });
  await third.close();
});

test("a failed open gives the lock back and carries no text of the browser", async () => {
  const locks = fakeLocks();
  const error = await openWebDriver({ database: "sis-pharma.db", environment: GOOD, locks, connect: async () => { throw new Error("OPFS says /private/path/SECRET"); } }).catch((e: unknown) => e);
  assert.ok(error instanceof WebDatabaseError);
  assert.equal(error.code, "open_failed");
  assert.ok(!error.message.includes("SECRET") && !error.message.includes("/private"));
  await new Promise((r) => setImmediate(r));
  assert.equal(locks.held.size, 0);
});

test("a database that does not answer is closed, the lock is given back, and it is reported as open_failed", async () => {
  const locks = fakeLocks();
  let closed = 0;
  const mute: SqlDriver = { exec: async () => undefined, all: async () => { throw new Error("no answer"); }, run: async () => ({ changes: 0 }), close: async () => { closed++; } };
  assert.equal(await codeOf(openWebDriver({ database: "sis-pharma.db", environment: GOOD, locks, connect: async () => mute })), "open_failed");
  const wrong: SqlDriver = { ...mute, all: async () => [{ v: 7 }] };
  assert.equal(await codeOf(openWebDriver({ database: "sis-pharma.db", environment: GOOD, locks, connect: async () => wrong })), "open_failed");
  assert.equal(closed, 2);
  await new Promise((r) => setImmediate(r));
  assert.equal(locks.held.size, 0);
});

test("closing the driver gives the lock back even if closing the database fails, and closing twice is harmless", async () => {
  const locks = fakeLocks();
  let closes = 0;
  const driver = await openWebDriver({ database: "sis-pharma.db", environment: GOOD, locks, connect: async () => nodeDriver(":memory:", { close: async () => { closes++; throw new Error("boom"); } }) });
  await assert.rejects(driver.close());
  await driver.close();
  assert.equal(closes, 1);
  await new Promise((r) => setImmediate(r));
  assert.equal(locks.held.size, 0);
});

test("the storage layer works on the web driver with no key, no audit signer and no checkpoint, and the data stays across a reopen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sis-web-"));
  try {
    const path = join(dir, "sis-pharma.db");
    const locks = fakeLocks();
    const open = () => openWebDriver({ database: "sis-pharma.db", environment: GOOD, locks, connect: async () => nodeDriver(path) });

    const first = await openStorage(await open());
    const pharmacyId = await first.createPharmacy({ name: "Web pharmacy", currency_code: "YER" });
    const scope = { pharmacyId, system: true as const };
    await first.transaction(scope, (tx) => tx.insert("suppliers", { name: "S" }));
    // No audit signer on the web (no key can be kept safely there): the audit call refuses; the record of events starts at stage 13.
    await assert.rejects(first.transaction(scope, (tx) => tx.audit({ action: "web.check" })), (e: unknown) => (e as { code?: string }).code === "invalid");
    await first.close();
    await new Promise((r) => setImmediate(r));

    const second = await openStorage(await open());
    assert.equal((await second.read(scope, (r) => r.list("suppliers"))).length, 1);
    assert.equal((await second.read(scope, (r) => r.get("pharmacies", pharmacyId)))?.["name"], "Web pharmacy");
    await second.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the web driver never applies a key and never claims a cipher", async () => {
  const seen: string[] = [];
  const base = nodeDriver();
  const spy: SqlDriver = { ...base, exec: async (sql) => { seen.push(sql); return base.exec(sql); }, all: async (sql, p) => { seen.push(sql); return base.all(sql, p); } };
  const driver = await openWebDriver({ database: "sis-pharma.db", environment: GOOD, locks: fakeLocks(), connect: async () => spy });
  await (await openStorage(driver)).close();
  assert.ok(seen.length > 0);
  assert.ok(!seen.some((sql) => /pragma\s+key|rekey|cipher_/i.test(sql)), "no key or cipher statement");
});

test("persistent storage is asked for once, never throws, and reports what the browser answered", async () => {
  let asked = 0;
  const browser = (persisted: boolean, answer: boolean) => ({ navigator: { storage: { persisted: async () => persisted, persist: async () => { asked++; return answer; } } } });
  assert.equal(await requestPersistentStorage(browser(true, false)), true);
  assert.equal(asked, 0); // already persistent: not asked again
  assert.equal(await requestPersistentStorage(browser(false, true)), true);
  assert.equal(await requestPersistentStorage(browser(false, false)), false);
  assert.equal(asked, 2);
  for (const nothing of [null, undefined, {}, { navigator: {} }, { navigator: { storage: {} } }]) assert.equal(await requestPersistentStorage(nothing), false);
  const throwing = { navigator: { storage: { persisted: async () => { throw new Error("no"); }, persist: async () => true } } };
  assert.equal(await requestPersistentStorage(throwing), false);
});
