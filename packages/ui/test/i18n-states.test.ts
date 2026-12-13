import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONNECTIVITIES, HIDDEN_CELL, SYNC_PHASES, stateWords,
  type ColumnDef, type ConnectionInput, type SyncSnapshot,
} from "../src/index.ts";

const ar = stateWords("ar");
const en = stateWords("en");
const arabic = /[\u0600-\u06FF]/;
const clean = (s: string | null | undefined) => { assert.ok(typeof s === "string" && s.trim() !== ""); assert.doesNotMatch(s, arabic); };

test("every fixed word has English, and an unknown language gives Arabic", () => {
  for (const group of ["state", "status", "feedback", "connectionText", "access", "list"] as const) {
    assert.deepEqual(Object.keys(en[group]).sort(), Object.keys(ar[group]).sort(), group);
    Object.values(en[group]).forEach(clean);
  }
  assert.equal(stateWords("fr"), ar);
});

test("empty, error and success decide the same in both languages", () => {
  for (const kind of ["empty", "emptyFiltered"] as const) {
    assert.equal(en.empty(kind).action, ar.empty(kind).action);
    clean(en.empty(kind).title);
    clean(en.empty(kind).message);
  }
  assert.equal(en.error("write"), undefined);
  clean(en.error("read")?.heading);
  clean(en.error("write", { message: "Nothing was saved." })?.message);
  assert.equal(en.success({ title: " " }), undefined);
  assert.equal(en.success({ title: "Invoice saved" })?.heading, "Done: Invoice saved");
  assert.equal(en.success({ title: "Done: saved" })?.heading, "Done: saved");
});

test("every sync case keeps its status and action and is in English", () => {
  const now = 10_000_000_000;
  const seen = new Set<string>();
  for (const connectivity of CONNECTIVITIES) for (const phase of SYNC_PHASES)
    for (const pendingCount of [0, 1, 7, -1]) for (const conflictCount of [0, 1, 3])
      for (const lastSyncedAt of [null, now - 300_000, now + 3_600_000]) {
        const sync: SyncSnapshot = { phase, pendingCount, conflictCount, lastSyncedAt };
        const input: ConnectionInput = { connectivity, sync, now };
        const a = ar.connection(input);
        const e = en.connection(input);
        seen.add(e.code);
        assert.deepEqual(
          [e.code, e.status, e.presentation, e.action, e.live],
          [a.code, a.status, a.presentation, a.action, a.live],
        );
        clean(e.heading);
        clean(e.message);
        if (e.action !== null) clean(e.actionLabel);
      }
  assert.equal(seen.size, 10);
  assert.equal(en.timeAgo(now - 60_000, now), "1 minute ago");
  assert.equal(en.timeAgo(now - 7_200_000, now), "2 hours ago");
  assert.equal(en.timeAgo(now + 3_600_000, now), null);
});

test("permission, offline and dialog words", () => {
  for (const kind of ["screen", "action"] as const) {
    const e = en.denied(kind, { permissionLabel: "products.view" });
    assert.equal(e.backLabel === null, ar.denied(kind).backLabel === null);
    assert.doesNotMatch(e.message, /products\.view/);
    clean(e.message);
  }
  clean(en.offlineBlocked().message);
  clean(en.hiddenValue().accessibilityLabel);
  assert.equal(en.dialogLabel("danger", "confirm", {}), undefined);
  assert.equal(en.dialogLabel("confirm", "confirm", {}), "Confirm");
  assert.equal(en.dialogLabel("danger", "cancel", {}), "Cancel");
});

test("list words", () => {
  type Row = { v: string | null | typeof HIDDEN_CELL };
  const col: ColumnDef<Row> = { id: "v", header: "Name", kind: "text", value: (r) => r.v };
  assert.equal(en.cell(col, { v: null }).text, "Not set");
  assert.equal(en.cell(col, { v: HIDDEN_CELL }).label, "Hidden by your permission");
  assert.equal(en.rowLabel([col], { v: "A" }), "Name: A");
  for (const p of ["noColumns", "badColumn", "badKey", "duplicateKey"] as const) clean(en.listError(p).message);
  for (const d of ["asc", "desc", null] as const) clean(en.sortLabel("Name", d));
  assert.deepEqual([0, 1, 5, -1].map((n) => en.itemCount(n)), ["No items", "1 item", "5 items", ""]);
});
