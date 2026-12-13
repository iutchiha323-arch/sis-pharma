// Task 3.18.4.1: the TypeScript driver of the Windows app. A fake `invoke` stands in for Tauri and Node's own SQLite stands in for the Rust
// database layer (it has no SQLCipher). The fake copies what Tauri does on the way: every argument and every reply is turned into JSON and back.
// What this does NOT prove: that the real Rust commands answer like the fake, that Tauri's own error shape is the one assumed here, or that
// anything works in a real window (3.18.5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  WINDOWS_DB_COMMANDS, WINDOWS_RUST_ERROR_CODES, WindowsDbError, openStorage, openWindowsDriver, toStorageError, windowsErrorOf,
  type WindowsInvoke,
} from "../src/index.ts";

interface Call { command: string; args: Record<string, unknown> | undefined }
interface Fake { invoke: WindowsInvoke; calls: Call[]; isOpen(): boolean }

const rustError = (code: string, message = `database error: ${code}`) => ({ code, message });
const viaJson = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

/** Plays the five Rust commands on node:sqlite. `delay` makes calls finish out of order unless the driver keeps them in order. */
function fakeRust(options: { delay?: (command: string) => number; cipherVersion?: unknown; replies?: Partial<Record<string, unknown>> } = {}): Fake {
  let db: DatabaseSync | null = null;
  const calls: Call[] = [];
  const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {
    db_open: () => {
      if (db !== null) throw rustError("already_open");
      db = new DatabaseSync(":memory:");
      return { cipherVersion: "fake-cipher 4.5.0" };
    },
    db_exec: (a) => { open().exec(String(a["sql"])); return null; },
    db_query: (a) => open().prepare(String(a["sql"])).all(...(a["params"] as never[] ?? [])).map((r) => ({ ...r })),
    db_run: (a) => ({ changes: Number(open().prepare(String(a["sql"])).run(...(a["params"] as never[] ?? [])).changes) }),
    db_close: () => { open().close(); db = null; return null; },
  };
  const open = (): DatabaseSync => { if (db === null) throw rustError("not_open"); return db; };
  const invoke: WindowsInvoke = async (command, args) => {
    calls.push({ command, args: args === undefined ? undefined : viaJson(args) });
    const wait = options.delay?.(command) ?? 0;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const handler = handlers[command];
    if (handler === undefined) throw `command ${command} not found`; // Tauri rejects with a plain string for this
    if (command in (options.replies ?? {})) { if (command === "db_open") handler(args ?? {}); return viaJson(options.replies?.[command]); }
    if (command === "db_open" && options.cipherVersion !== undefined) { handler(args ?? {}); return { cipherVersion: options.cipherVersion }; }
    try {
      return viaJson(handler(viaJson(args ?? {})));
    } catch (error) {
      if (error instanceof Error) throw rustError("sql", error.message); // what Rust does with a SQLite error
      throw error;
    }
  };
  return { invoke, calls, isOpen: () => db !== null };
}

const codeOf = async (work: Promise<unknown>): Promise<string> => {
  try { await work; return "no error"; } catch (e) { return e instanceof WindowsDbError ? e.code : `other:${String(e)}`; }
};

test("the five command names are the ones main.rs registers, and the driver sends no other", async () => {
  assert.deepEqual(Object.values(WINDOWS_DB_COMMANDS), ["db_open", "db_exec", "db_query", "db_run", "db_close"]);
  const fake = fakeRust();
  const driver = await openWindowsDriver({ invoke: fake.invoke });
  await driver.exec("CREATE TABLE t (a TEXT, b INTEGER)");
  await driver.run("INSERT INTO t VALUES (?, ?)", ["x", 1]);
  await driver.all("SELECT * FROM t");
  await driver.close();
  assert.deepEqual(fake.calls.map((c) => c.command), ["db_open", "db_exec", "db_run", "db_query", "db_close"]);
});

test("open reports the cipher version of Rust and sends no argument: no key, no path", async () => {
  const fake = fakeRust();
  const driver = await openWindowsDriver({ invoke: fake.invoke });
  assert.equal(driver.cipherVersion, "fake-cipher 4.5.0");
  assert.deepEqual(fake.calls, [{ command: "db_open", args: undefined }]);
  await driver.close();
});

test("only `sql` and `params` are ever sent, whatever the caller passes", async () => {
  const fake = fakeRust();
  const driver = await openWindowsDriver({ invoke: fake.invoke });
  await driver.exec("CREATE TABLE t (a TEXT)");
  await driver.run("INSERT INTO t VALUES (?)", ["key"]);
  await driver.all("SELECT a FROM t WHERE a = ?", ["path"]);
  for (const call of fake.calls.slice(1)) {
    for (const name of Object.keys(call.args ?? {})) assert.ok(name === "sql" || name === "params", `argument ${name}`);
  }
  assert.deepEqual(fake.calls[1]?.args, { sql: "CREATE TABLE t (a TEXT)" });
  assert.deepEqual(fake.calls[3]?.args, { sql: "SELECT a FROM t WHERE a = ?", params: ["path"] });
  await driver.close();
});

test("exec, run and all round trip: rows, changes, null, numbers, Arabic text and text that looks like SQL", async () => {
  const driver = await openWindowsDriver({ invoke: fakeRust().invoke });
  await driver.exec("CREATE TABLE p (id INTEGER PRIMARY KEY, name TEXT, price REAL, note TEXT)");
  const attack = "x'); DROP TABLE p; --";
  assert.deepEqual(await driver.run("INSERT INTO p (name, price, note) VALUES (?, ?, ?)", ["باراسيتامول ٥٠٠", 12.5, null]), { changes: 1 });
  assert.deepEqual(await driver.run("INSERT INTO p (name, price, note) VALUES (?, ?, ?)", [attack, 0, "ملاحظة"]), { changes: 1 });
  assert.deepEqual(await driver.all("SELECT name, price, note FROM p ORDER BY id"), [
    { name: "باراسيتامول ٥٠٠", price: 12.5, note: null },
    { name: attack, price: 0, note: "ملاحظة" },
  ]);
  assert.deepEqual(await driver.run("UPDATE p SET price = price + 1", []), { changes: 2 });
  assert.deepEqual(await driver.all("SELECT count(*) AS c FROM p"), [{ c: 2 }]);
  assert.deepEqual(await driver.all("SELECT * FROM p WHERE id = ?", [999]), []);
  await driver.close();
});

test("a parameter that is not null, a string or a finite number is refused BEFORE anything is sent", async () => {
  const fake = fakeRust();
  const driver = await openWindowsDriver({ invoke: fake.invoke });
  await driver.exec("CREATE TABLE t (a)");
  const before = fake.calls.length;
  const bad: unknown[] = [undefined, true, false, 10n, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, {}, [], () => 1, Symbol("s"), "\ud800", "a\udc00b", new Date(0)];
  for (const value of bad) {
    assert.equal(await codeOf(driver.run("INSERT INTO t VALUES (?)", [value as never])), "invalid_parameter", String(typeof value));
    assert.equal(await codeOf(driver.all("SELECT ?", [value as never])), "invalid_parameter");
  }
  assert.equal(await codeOf(driver.all("SELECT ?", "x" as never)), "invalid_parameter", "params must be an array");
  assert.equal(await codeOf(driver.run("INSERT INTO t VALUES (?)", { 0: "x" } as never)), "invalid_parameter");
  assert.equal(fake.calls.length, before, "nothing reached Tauri");
  assert.deepEqual(await driver.all("SELECT count(*) AS c FROM t"), [{ c: 0 }]);
  await driver.close();
});

test("NaN is never turned into a silent NULL, and a well formed emoji is accepted", async () => {
  const driver = await openWindowsDriver({ invoke: fakeRust().invoke });
  await driver.exec("CREATE TABLE t (a)");
  assert.equal(await codeOf(driver.run("INSERT INTO t VALUES (?)", [Number.NaN])), "invalid_parameter");
  assert.deepEqual(await driver.all("SELECT count(*) AS c FROM t"), [{ c: 0 }]);
  await driver.run("INSERT INTO t VALUES (?)", ["💊 دواء"]);
  assert.deepEqual(await driver.all("SELECT a FROM t"), [{ a: "💊 دواء" }]);
  await driver.close();
});

test("an empty or non text statement is refused before it is sent", async () => {
  const fake = fakeRust();
  const driver = await openWindowsDriver({ invoke: fake.invoke });
  const before = fake.calls.length;
  for (const sql of ["", 5, null, undefined, {}, "\ud800"]) {
    assert.equal(await codeOf(driver.exec(sql as never)), "invalid_parameter");
    assert.equal(await codeOf(driver.all(sql as never)), "invalid_parameter");
    assert.equal(await codeOf(driver.run(sql as never, [])), "invalid_parameter");
  }
  assert.equal(fake.calls.length, before);
  await driver.close();
});

test("a SQLite error keeps SQLite's own text, so the storage layer still sees UNIQUE, rule and busy errors", async () => {
  const driver = await openWindowsDriver({ invoke: fakeRust().invoke });
  await driver.exec("CREATE TABLE u (name TEXT UNIQUE); CREATE TRIGGER no_edit BEFORE UPDATE ON u BEGIN SELECT RAISE(ABORT, 'append_only'); END;");
  await driver.run("INSERT INTO u VALUES (?)", ["a"]);
  const unique = await driver.run("INSERT INTO u VALUES (?)", ["a"]).catch((e: unknown) => e);
  assert.ok(unique instanceof WindowsDbError);
  assert.equal(unique.code, "sql");
  assert.equal(toStorageError(unique).code, "unique");
  const rule = await driver.run("UPDATE u SET name = ?", ["b"]).catch((e: unknown) => e);
  assert.equal(toStorageError(rule).code, "rule");
  assert.equal(toStorageError(rule).message, "append_only");
  const busy = windowsErrorOf(rustError("busy", "database is locked"));
  assert.equal(busy.code, "busy");
  assert.equal(toStorageError(busy).code, "busy");
  await driver.close();
});

test("every other Rust code becomes the same code with fixed text, and the text sent by Rust is dropped", () => {
  for (const code of WINDOWS_RUST_ERROR_CODES) {
    if (code === "sql") continue;
    const error = windowsErrorOf({ code, message: "C:\\Users\\Ali\\sis-pharma.db secret a1a1a1" });
    assert.equal(error.code, code);
    assert.doesNotMatch(error.message, /Users|secret|a1a1/);
    if (code !== "busy") assert.equal(error.message, `windows database error: ${code}`);
  }
});

test("a `sql` error longer than 300 characters is cut, and one without text is a bad reply", () => {
  assert.equal(windowsErrorOf({ code: "sql", message: "x".repeat(1000) }).message.length, 300);
  assert.equal(windowsErrorOf({ code: "sql", message: "" }).code, "bad_reply");
  assert.equal(windowsErrorOf({ code: "sql" }).code, "bad_reply");
  assert.equal(windowsErrorOf({ code: "sql", message: 5 }).code, "bad_reply");
});

test("what Tauri itself throws is a bridge failure with no text: a string, an Error, an unknown code, null", () => {
  for (const thrown of ["command db_open not found", new TypeError("Cannot read properties of undefined (reading 'invoke')"), { code: "teapot", message: "x" }, { message: "x" }, null, undefined, 42, []]) {
    const error = windowsErrorOf(thrown);
    assert.equal(error.code, "bridge_failed");
    assert.equal(error.message, "windows database error: bridge_failed");
    assert.equal(error.cause, undefined, "the original error is not kept");
  }
});

test("outside Tauri (invoke throws at once) the open fails with bridge_failed and nothing else", async () => {
  const outside: WindowsInvoke = async () => { throw new TypeError("window.__TAURI_INTERNALS__ is undefined"); };
  assert.equal(await codeOf(openWindowsDriver({ invoke: outside })), "bridge_failed");
  const sync: WindowsInvoke = () => { throw new TypeError("sync throw"); };
  assert.equal(await codeOf(openWindowsDriver({ invoke: sync })), "bridge_failed");
  assert.equal(await codeOf(openWindowsDriver({ invoke: undefined as never })), "bridge_failed");
});

test("the Rust errors of the open reach the caller as they are (key_missing, wrong_key, cipher_unavailable, key_store_not_ready)", async () => {
  for (const code of ["key_missing", "wrong_key", "cipher_unavailable", "key_store_not_ready", "key_store_failed", "key_invalid", "open_failed"]) {
    const invoke: WindowsInvoke = async () => { throw rustError(code); };
    assert.equal(await codeOf(openWindowsDriver({ invoke })), code);
  }
});

test("a reply of the wrong shape is a bad reply; a bad open reply closes the database it may have opened", async () => {
  for (const cipherVersion of ["", 5, null, {}, "x".repeat(65)]) {
    const fake = fakeRust({ cipherVersion });
    assert.equal(await codeOf(openWindowsDriver({ invoke: fake.invoke })), "bad_reply");
    assert.equal(fake.isOpen(), false, "closed again");
    assert.equal(fake.calls.at(-1)?.command, "db_close");
  }
  for (const reply of [null, "ok", 5, []]) {
    const fake = fakeRust({ replies: { db_open: reply } });
    assert.equal(await codeOf(openWindowsDriver({ invoke: fake.invoke })), "bad_reply");
    assert.equal(fake.isOpen(), false);
  }
});

test("rows must be a list of plain objects of null, text and finite numbers; changes a whole number from 0", async () => {
  const wrongRows = [null, {}, "x", 5, [1], [null], [[]], [{ a: true }], [{ a: {} }], [{ a: [1] }]];
  for (const rows of wrongRows) {
    const driver = await openWindowsDriver({ invoke: fakeRust({ replies: { db_query: rows } }).invoke });
    assert.equal(await codeOf(driver.all("SELECT 1")), "bad_reply", JSON.stringify(rows));
  }
  for (const changes of [-1, 1.5, "1", null, undefined, 2 ** 53]) {
    const driver = await openWindowsDriver({ invoke: fakeRust({ replies: { db_run: { changes } } }).invoke });
    assert.equal(await codeOf(driver.run("DELETE FROM t", [])), "bad_reply", String(changes));
  }
  for (const reply of [{}, null, "x", 3]) {
    const driver = await openWindowsDriver({ invoke: fakeRust({ replies: { db_run: reply } }).invoke });
    assert.equal(await codeOf(driver.run("DELETE FROM t", [])), "bad_reply");
  }
  const odd = await openWindowsDriver({ invoke: fakeRust({ replies: { db_exec: { surprise: 1 }, db_close: "x" } }).invoke });
  assert.equal(await codeOf(odd.exec("SELECT 1")), "bad_reply");
  assert.equal(await codeOf(odd.close()), "bad_reply");
});

test("calls run one at a time, in the order they were made, even when the first is the slowest", async () => {
  const delays: Record<string, number> = { db_exec: 30, db_run: 5, db_query: 1 };
  const fake = fakeRust({ delay: (command) => delays[command] ?? 0 });
  const driver = await openWindowsDriver({ invoke: fake.invoke });
  const finished: string[] = [];
  const work = [
    driver.exec("CREATE TABLE t (a)").then(() => finished.push("exec")),
    driver.run("INSERT INTO t VALUES (1)", []).then(() => finished.push("run")),
    driver.all("SELECT count(*) AS c FROM t").then((rows) => { finished.push(`query:${String(rows[0]?.["c"])}`); }),
  ];
  await Promise.all(work);
  assert.deepEqual(finished, ["exec", "run", "query:1"]);
  assert.deepEqual(fake.calls.map((c) => c.command), ["db_open", "db_exec", "db_run", "db_query"]);
  await driver.close();
});

test("a failed call does not stop the calls queued after it", async () => {
  const driver = await openWindowsDriver({ invoke: fakeRust().invoke });
  const results = await Promise.allSettled([driver.exec("NOT SQL AT ALL"), driver.all("SELECT 41 + 1 AS answer")]);
  assert.equal(results[0]?.status, "rejected");
  assert.deepEqual(results[1], { status: "fulfilled", value: [{ answer: 42 }] });
  await driver.close();
});

test("close: once, idempotent, and after it every call is refused with not_open without being sent", async () => {
  const fake = fakeRust();
  const driver = await openWindowsDriver({ invoke: fake.invoke });
  const pending = driver.all("SELECT 1 AS one"); // made before close: still runs
  const first = driver.close();
  const second = driver.close();
  assert.deepEqual(await pending, [{ one: 1 }]);
  await Promise.all([first, second]);
  await driver.close();
  assert.equal(fake.calls.filter((c) => c.command === "db_close").length, 1, "db_close is sent once");
  const before = fake.calls.length;
  assert.equal(await codeOf(driver.exec("SELECT 1")), "not_open");
  assert.equal(await codeOf(driver.all("SELECT 1")), "not_open");
  assert.equal(await codeOf(driver.run("SELECT 1", [])), "not_open");
  assert.equal(fake.calls.length, before);
  assert.equal(fake.isOpen(), false);
});

test("a second open while one is open fails with already_open and leaves the first one working", async () => {
  const fake = fakeRust();
  const first = await openWindowsDriver({ invoke: fake.invoke });
  assert.equal(await codeOf(openWindowsDriver({ invoke: fake.invoke })), "already_open");
  assert.deepEqual(await first.all("SELECT 7 AS n"), [{ n: 7 }]);
  await first.close();
  const again = await openWindowsDriver({ invoke: fake.invoke }); // after close it can be opened again
  await again.close();
});

test("the storage layer runs on it: migrations, insert, read, a transaction that rolls back, reopen", async () => {
  const fake = fakeRust();
  const driver = await openWindowsDriver({ invoke: fake.invoke });
  const storage = await openStorage(driver);
  const pharmacyId = await storage.createPharmacy({ name: "صيدلية الاختبار", currency_code: "YER" });
  const scope = { pharmacyId, system: true as const };
  await storage.transaction(scope, (tx) => tx.insert("suppliers", { name: "مورد" }));
  await assert.rejects(storage.transaction(scope, async (tx) => { await tx.insert("suppliers", { name: "لن يحفظ" }); throw new Error("rollback"); }));
  const suppliers = await storage.read(scope, (r) => r.list("suppliers"));
  assert.deepEqual(suppliers.map((s) => s["name"]), ["مورد"]);
  await storage.close();
  assert.equal(fake.isOpen(), false);
  const sent = fake.calls.flatMap((c) => (typeof c.args?.["sql"] === "string" ? [c.args["sql"]] : []));
  assert.ok(sent.length > 10);
  assert.ok(!sent.some((sql) => /pragma\s+(key|rekey|hexkey|kdf_iter|cipher_)|attach\s|load_extension|sqlcipher_export/i.test(sql)), "the storage layer sends nothing the Rust guard would refuse");
});
