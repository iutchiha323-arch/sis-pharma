import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { currentVersion, migrate, migrations, rollbackTo, type Migration, type MigrationDb } from "../src/index.ts";

function open() {
  const raw = new DatabaseSync(":memory:");
  const db: MigrationDb = {
    exec: async (sql) => { raw.exec(sql); },
    all: async (sql) => raw.prepare(sql).all() as Record<string, unknown>[],
  };
  return { raw, db };
}
const n = migrations.length;
const extra = (up: string, down?: string): Migration => ({ version: n + 1, name: "t", up, ...(down ? { down } : {}) });
const addPharmacy = (raw: DatabaseSync) =>
  raw.exec(`INSERT INTO pharmacies (id,name,currency_code,created_at,updated_at)
    VALUES ('00000000-0000-0000-0000-000000000001','P','YER',1,1)`);
const count = (raw: DatabaseSync) => raw.prepare("SELECT count(*) c FROM pharmacies").get()!["c"];

test("generated migrations are in sync with schema/*.sql", () => {
  const file = new URL("../src/migrations.generated.ts", import.meta.url);
  const before = readFileSync(file, "utf8");
  execFileSync(process.execPath, [new URL("../scripts/gen-migrations.mjs", import.meta.url).pathname]);
  assert.equal(readFileSync(file, "utf8"), before);
});

test("fresh database is created once; second run applies nothing", async () => {
  const { raw, db } = open();
  assert.equal(await currentVersion(db, migrations), 0);
  assert.deepEqual(await migrate(db, migrations), migrations.map((m) => m.version));
  assert.deepEqual(await migrate(db, migrations), []);
  assert.equal(await currentVersion(db, migrations), n);
  assert.equal(raw.prepare("SELECT count(*) c FROM schema_migrations WHERE checksum IS NULL").get()!["c"], 0);
});

test("upgrade from version 1 keeps data", async () => {
  const { raw, db } = open();
  await migrate(db, migrations.slice(0, 1));
  addPharmacy(raw);
  assert.deepEqual(await migrate(db, migrations), migrations.slice(1).map((m) => m.version));
  assert.equal(count(raw), 1);
  assert.equal(raw.prepare("PRAGMA integrity_check").get()!["integrity_check"], "ok");
});

test("failed migration leaves no partial change", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addPharmacy(raw);
  const bad = extra("CREATE TABLE half (x); DELETE FROM pharmacies; INSERT INTO missing VALUES (1);");
  await assert.rejects(migrate(db, [...migrations, bad]), /rolled back/);
  assert.equal(await currentVersion(db, migrations), n);
  assert.equal(count(raw), 1);
  assert.equal(raw.prepare("SELECT 1 FROM sqlite_schema WHERE name='half'").get(), undefined);
});

test("rollback works only where a down script exists", async () => {
  const { raw, db } = open();
  const list = [...migrations, extra("CREATE TABLE tmp (x);", "DROP TABLE tmp;")];
  await migrate(db, list);
  addPharmacy(raw);
  // Roll back only the test migration: real migrations such as 0003 (audit HMAC) have no down script on purpose.
  await rollbackTo(db, list, n);
  assert.equal(await currentVersion(db, list), n);
  assert.equal(count(raw), 1);
  await migrate(db, list);
  const noDown = [...list, { version: n + 2, name: "u", up: "CREATE TABLE keep (x);" }];
  await migrate(db, noDown);
  await assert.rejects(rollbackTo(db, noDown, n), /cannot be rolled back/);
  assert.equal(await currentVersion(db, noDown), n + 2);
});

test("edited, newer or unknown databases are refused", async () => {
  const { db } = open();
  await migrate(db, migrations);
  const edited = migrations.map((m, i) => (i === 0 ? { ...m, up: `${m.up}-- edit\n` } : m));
  await assert.rejects(migrate(db, edited), /was changed/);
  await assert.rejects(migrate(db, migrations.slice(0, 1)), /newer/);
  const other = open();
  other.raw.exec("CREATE TABLE foreign_app (x)");
  await assert.rejects(migrate(other.db, migrations), /no migration history/);
});
