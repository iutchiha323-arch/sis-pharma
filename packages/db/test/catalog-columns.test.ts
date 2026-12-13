// Task 4.7.1: migration 0005 (catalog columns, indexes, guards). No medicine data is ever inserted by the migration itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { currentVersion, migrate, migrations, rollbackTo, type MigrationDb } from "../src/index.ts";

const ID1 = "11111111-1111-1111-1111-111111111111";
const ID2 = "22222222-2222-2222-2222-222222222222";

function open() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON;");
  const db: MigrationDb = {
    exec: async (sql) => { raw.exec(sql); },
    all: async (sql) => raw.prepare(sql).all() as Record<string, unknown>[],
  };
  return { raw, db };
}
const addEntry = (raw: DatabaseSync, id: string, extra: { brand?: string; source?: string; generic?: string; barcode?: string | null } = {}) =>
  raw.prepare(`INSERT INTO medicine_catalog_entries (id, brand_name, generic_name, barcode, source, created_at, updated_at) VALUES (?,?,?,?,?,1,1)`)
    .run(id, extra.brand ?? "Brand", extra.generic ?? null, extra.barcode ?? null, extra.source ?? "manual");
const columns = (raw: DatabaseSync) =>
  (raw.prepare("PRAGMA table_info(medicine_catalog_entries)").all() as { name: string }[]).map((c) => c.name);
const names = (raw: DatabaseSync, type: string) =>
  (raw.prepare("SELECT name FROM sqlite_schema WHERE type = ? AND tbl_name = 'medicine_catalog_entries' AND name NOT LIKE 'sqlite_%' ORDER BY name").all(type) as { name: string }[]).map((r) => r.name);
const one = (raw: DatabaseSync, sql: string, ...args: (string | number)[]) => raw.prepare(sql).get(...args) as Record<string, unknown>;

test("0005 exists after 0004, has a down script and is named catalog_columns", () => {
  const m = migrations.find((x) => x.version === 5);
  assert.equal(m?.name, "catalog_columns");
  assert.match(m?.down ?? "", /DROP COLUMN status/);
});

test("a new database has the new columns, indexes and triggers, and the migration adds no medicine rows", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  for (const c of ["status", "row_version", "search_text"]) assert.ok(columns(raw).includes(c), c);
  assert.deepEqual(names(raw, "index").filter((n) => n.startsWith("idx_")),
    ["idx_catalog_entries_barcode", "idx_catalog_entries_brand", "idx_catalog_entries_status_brand"]);
  assert.deepEqual(names(raw, "trigger"),
    ["medicine_catalog_entries_keep_fields", "medicine_catalog_entries_no_delete", "medicine_catalog_entries_require_fields"]);
  assert.equal(one(raw, "SELECT count(*) c FROM medicine_catalog_entries")["c"], 0);
});

test("a new entry starts active, version 1, with an empty search text", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addEntry(raw, ID1);
  const row = one(raw, "SELECT status, row_version, search_text FROM medicine_catalog_entries WHERE id = ?", ID1);
  assert.deepEqual({ ...row }, { status: "active", row_version: 1, search_text: "" });
});

test("upgrading from version 4 keeps existing entries, makes them active and backfills a simple search text", async () => {
  const { raw, db } = open();
  await migrate(db, migrations.slice(0, 4));
  assert.equal(await currentVersion(db, migrations), 4);
  raw.prepare(`INSERT INTO medicine_catalog_entries (id, brand_name, generic_name, barcode, source, created_at, updated_at) VALUES (?,?,?,?,?,5,5)`)
    .run(ID1, "AbC Brand", "Gen Name", "6221234", "manual");
  addEntry(raw, ID2, { brand: "Solo" }); // no optional fields: the backfill must not turn into NULL
  assert.deepEqual(await migrate(db, migrations.slice(0, 5)), [5]); // later migrations are tested in their own files
  const a = one(raw, "SELECT brand_name, status, row_version, search_text, created_at FROM medicine_catalog_entries WHERE id = ?", ID1);
  assert.equal(a["brand_name"], "AbC Brand");
  assert.equal(a["status"], "active");
  assert.equal(a["row_version"], 1);
  assert.equal(a["created_at"], 5);
  assert.equal(a["search_text"], "abc brand gen name 6221234");
  assert.equal(one(raw, "SELECT search_text s FROM medicine_catalog_entries WHERE id = ?", ID2)["s"], "solo");
  assert.equal(one(raw, "PRAGMA integrity_check")["integrity_check"], "ok");
});

test("the database refuses a bad status, a version below 1, a blank brand name and a blank source", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addEntry(raw, ID1);
  assert.throws(() => raw.prepare("UPDATE medicine_catalog_entries SET status = 'deleted' WHERE id = ?").run(ID1), /CHECK/);
  assert.throws(() => raw.prepare("UPDATE medicine_catalog_entries SET row_version = 0 WHERE id = ?").run(ID1), /CHECK/);
  assert.throws(() => addEntry(raw, ID2, { brand: "   " }), /catalog_entry_invalid/);
  assert.throws(() => addEntry(raw, ID2, { source: "" }), /catalog_entry_invalid/);
  assert.throws(() => raw.prepare("UPDATE medicine_catalog_entries SET brand_name = ' ' WHERE id = ?").run(ID1), /catalog_entry_invalid/);
  assert.throws(() => raw.prepare("UPDATE medicine_catalog_entries SET source = '' WHERE id = ?").run(ID1), /catalog_entry_invalid/);
  raw.prepare("UPDATE medicine_catalog_entries SET status = 'inactive', row_version = 2 WHERE id = ?").run(ID1); // the allowed change
  assert.equal(one(raw, "SELECT status FROM medicine_catalog_entries WHERE id = ?", ID1)["status"], "inactive");
});

test("an entry is never physically deleted, not even with INSERT OR REPLACE", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addEntry(raw, ID1);
  assert.throws(() => raw.prepare("DELETE FROM medicine_catalog_entries WHERE id = ?").run(ID1), /no_physical_delete/);
  assert.throws(() => raw.prepare(
    `INSERT OR REPLACE INTO medicine_catalog_entries (id, brand_name, source, created_at, updated_at) VALUES (?, 'X', 'manual', 1, 1)`).run(ID1),
  /no_physical_delete/);
  assert.equal(one(raw, "SELECT count(*) c FROM medicine_catalog_entries")["c"], 1);
});

test("the indexes are used by the barcode and brand lookups", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  const plan = (sql: string) => (raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join(" | ");
  assert.match(plan("SELECT id FROM medicine_catalog_entries WHERE barcode = '6221234'"), /idx_catalog_entries_barcode/);
  assert.match(plan("SELECT id FROM medicine_catalog_entries WHERE status = 'active' ORDER BY brand_name"), /idx_catalog_entries_status_brand/);
});

test("an inactive entry stays in the table and can be read", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addEntry(raw, ID1);
  raw.prepare("UPDATE medicine_catalog_entries SET status = 'inactive' WHERE id = ?").run(ID1);
  assert.equal(one(raw, "SELECT status FROM medicine_catalog_entries WHERE id = ?", ID1)["status"], "inactive");
});

test("rollback to 4 drops the new columns, indexes and triggers and keeps every entry", async () => {
  const { raw, db } = open();
  await migrate(db, migrations.slice(0, 5)); // this file is about 0005, so it stops there
  addEntry(raw, ID1, { brand: "Keep Me", barcode: "123" });
  await rollbackTo(db, migrations, 4);
  assert.equal(await currentVersion(db, migrations), 4);
  for (const c of ["status", "row_version", "search_text"]) assert.ok(!columns(raw).includes(c), c);
  assert.deepEqual(names(raw, "index").filter((n) => n.startsWith("idx_")), []);
  assert.deepEqual(names(raw, "trigger"), []);
  assert.equal(one(raw, "SELECT brand_name FROM medicine_catalog_entries WHERE id = ?", ID1)["brand_name"], "Keep Me");
  assert.equal(raw.prepare("SELECT 1 FROM sqlite_temp_schema WHERE name = '_catalog_down_guard'").get(), undefined);
  assert.deepEqual(await migrate(db, migrations.slice(0, 5)), [5]); // and it can be applied again
});

test("rollback is refused, and changes nothing, while an entry is inactive", async () => {
  const { raw, db } = open();
  await migrate(db, migrations.slice(0, 5));
  addEntry(raw, ID1);
  raw.prepare("UPDATE medicine_catalog_entries SET status = 'inactive' WHERE id = ?").run(ID1);
  await assert.rejects(rollbackTo(db, migrations, 4));
  assert.equal(await currentVersion(db, migrations), 5);
  assert.ok(columns(raw).includes("status"));
  assert.equal(one(raw, "SELECT status FROM medicine_catalog_entries WHERE id = ?", ID1)["status"], "inactive");
  assert.equal(names(raw, "trigger").length, 3);
});
