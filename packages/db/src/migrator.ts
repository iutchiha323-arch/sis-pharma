export interface Migration {
  version: number;
  name: string;
  up: string;
  /** Provide only when reverting does not destroy business data. */
  down?: string;
}

/** Minimal driver. The caller must not use the connection while migrating. */
export interface MigrationDb {
  exec(sql: string): Promise<void>;
  all(sql: string): Promise<Record<string, unknown>[]>;
}

export class MigrationError extends Error {
  readonly version: number;
  constructor(message: string, version: number, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "MigrationError";
    this.version = version;
  }
}

/** FNV-1a: detects accidental edits to an applied migration. NOT a security control. */
export function checksum(sql: string): string {
  let h = 0x811c9dc5;
  const text = sql.replace(/\r\n/g, "\n");
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

const quote = (s: string): string => `'${s.replace(/'/g, "''")}'`;

function validate(list: readonly Migration[]): void {
  list.forEach((m, i) => {
    if (m.version !== i + 1) throw new MigrationError("versions must be 1, 2, 3, ...", m.version);
    for (const sql of [m.up, m.down ?? ""]) {
      if (/^\s*(COMMIT|ROLLBACK|END\s+TRANSACTION|BEGIN\s*(;|TRANSACTION|IMMEDIATE|DEFERRED|EXCLUSIVE))/im.test(sql)) {
        throw new MigrationError("migrations must not control transactions", m.version);
      }
    }
  });
}

async function hasChecksum(db: MigrationDb): Promise<boolean> {
  return (await db.all("PRAGMA table_info(schema_migrations)")).some((c) => c["name"] === "checksum");
}

/** Reads the current version and verifies the history matches this build. */
export async function currentVersion(db: MigrationDb, list: readonly Migration[]): Promise<number> {
  const tables = await db.all("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
  if (tables.length === 0) return 0;
  if (!tables.some((t) => t["name"] === "schema_migrations")) {
    throw new MigrationError("database has tables but no migration history", 0);
  }
  const rows = await db.all("SELECT * FROM schema_migrations ORDER BY version");
  if (rows.length === 0) throw new MigrationError("migration history is empty", 0);
  rows.forEach((row, i) => {
    const version = Number(row["version"]);
    if (version !== i + 1) throw new MigrationError("migration history has a gap", version);
    const m = list[i];
    if (!m) throw new MigrationError("database is newer than this application", version);
    if (row["name"] !== m.name || (row["checksum"] != null && row["checksum"] !== checksum(m.up))) {
      throw new MigrationError("an applied migration was changed", version);
    }
  });
  return rows.length;
}

async function transaction<T>(db: MigrationDb, work: () => Promise<T>): Promise<T> {
  await db.exec("BEGIN IMMEDIATE");
  try {
    const result = await work();
    if ((await db.all("PRAGMA foreign_key_check")).length > 0) throw new Error("foreign key check failed");
    await db.exec("COMMIT");
    return result;
  } catch (error) {
    // SQLite may already have rolled back; keep the original error.
    await db.exec("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

const prepare = (db: MigrationDb) => db.exec("PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;");

/** Applies pending migrations in order, one transaction each. Returns the applied versions. */
export async function migrate(
  db: MigrationDb,
  list: readonly Migration[],
  now: () => number = Date.now,
): Promise<number[]> {
  validate(list);
  await prepare(db);
  await currentVersion(db, list);
  const applied: number[] = [];
  for (const m of list) {
    try {
      await transaction(db, async () => {
        // Re-read inside the write lock so a migration can never run twice.
        if ((await currentVersion(db, list)) >= m.version) return;
        await db.exec(m.up);
        await db.exec(
          `INSERT INTO schema_migrations (version, name, applied_at) VALUES (${m.version}, ${quote(m.name)}, ${Math.trunc(now())})`,
        );
        if (await hasChecksum(db)) {
          for (const done of list.slice(0, m.version)) {
            await db.exec(
              `UPDATE schema_migrations SET checksum = ${quote(checksum(done.up))} WHERE version = ${done.version} AND checksum IS NULL`,
            );
          }
        }
        applied.push(m.version);
      });
    } catch (cause) {
      throw new MigrationError(`migration ${m.version} (${m.name}) failed and was rolled back`, m.version, { cause });
    }
  }
  return applied;
}

/** Reverts down to `target` in ONE transaction; refuses if any step has no `down`. */
export async function rollbackTo(db: MigrationDb, list: readonly Migration[], target: number): Promise<void> {
  validate(list);
  await prepare(db);
  await transaction(db, async () => {
    const current = await currentVersion(db, list);
    if (!Number.isInteger(target) || target < 1 || target > current) {
      throw new MigrationError("invalid rollback target", target);
    }
    const steps = list.slice(target, current).reverse();
    const blocked = steps.find((m) => m.down === undefined);
    if (blocked) throw new MigrationError(`migration ${blocked.version} cannot be rolled back`, blocked.version);
    for (const m of steps) {
      await db.exec(m.down!);
      await db.exec(`DELETE FROM schema_migrations WHERE version = ${m.version}`);
    }
  });
}
