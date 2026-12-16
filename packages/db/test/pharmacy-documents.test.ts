import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import {
  DOCUMENT_TEMPLATE_KEY, defaultDocumentTemplates, getDocumentTemplateSettings, getPharmacyIdentity,
  saveDocumentTemplateSettings, updatePharmacyIdentity,
} from "../../core/src/pharmacy-documents.ts";
import { createUser } from "../../core/src/user-management.ts";
const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;
async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    run: async (sql, params) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "صيدلية الأمل", currency_code: "YER" },
    owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner = { pharmacyId, userId };
  const userWith = async (role: string, username: string) => {
    const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (length: number) => new Uint8Array(length).fill(3) };
    const created = await createUser(deps, owner, { username, displayName: username, password: "correct-horse-9", role });
    return { pharmacyId, userId: created.userId };
  };
  return { db, store, owner, pharmacyId, userWith };
}
test("pharmacy identity is updated with a version check and an aggregate-only signed audit event", async () => {
  const { db, store, owner, pharmacyId } = await setup();
  const before = await getPharmacyIdentity(store, owner);
  assert.equal(before.currencyCode, "YER");
  const saved = await updatePharmacyIdentity(store, owner, {
    name: "  صيدلية   الشفاء ", address: " صنعاء - شارع   التحرير ", phone: "٠٧٧٧ ١٢٣ ٤٥٦",
  }, before.version);
  assert.equal(saved.changed, true);
  assert.equal(saved.identity.name, "صيدلية الشفاء");
  assert.equal(saved.identity.address, "صنعاء - شارع التحرير");
  assert.equal(saved.identity.phone, "0777 123 456");
  assert.equal(saved.identity.currencyCode, "YER");
  assert.equal(saved.identity.version, before.version + 1);
  const audit = db.prepare("SELECT action, metadata FROM audit_events WHERE pharmacy_id = ? AND action = 'pharmacy.identity.update'").get(pharmacyId) as { action: string; metadata: string };
  assert.equal(audit.action, "pharmacy.identity.update");
  assert.equal(audit.metadata, JSON.stringify({ fields: "address,name,phone" }));
  assert.equal((await store.verifyAuditChain({ pharmacyId, system: true })).issues.length, 0);
});
test("identity rejects invalid values, stale versions and unauthorized writers without changing data", async () => {
  const { store, owner, userWith } = await setup();
  const before = await getPharmacyIdentity(store, owner);
  await assert.rejects(updatePharmacyIdentity(store, owner, { name: " ", address: null, phone: null }, before.version), code("name_invalid"));
  await assert.rejects(updatePharmacyIdentity(store, owner, { name: "P", address: "x".repeat(201), phone: null }, before.version), code("address_invalid"));
  await assert.rejects(updatePharmacyIdentity(store, owner, { name: "P", address: null, phone: "call me" }, before.version), code("phone_invalid"));
  const manager = await userWith("manager", "manager");
  const managerSaved = await updatePharmacyIdentity(store, manager, { name: "صيدلية الشفاء", address: null, phone: null }, before.version);
  assert.equal(managerSaved.identity.name, "صيدلية الشفاء");
  await assert.rejects(updatePharmacyIdentity(store, owner, { name: "اسم قديم", address: null, phone: null }, before.version), code("conflict"));
  const cashier = await userWith("cashier", "cashier");
  const latest = await getPharmacyIdentity(store, owner);
  await assert.rejects(getPharmacyIdentity(store, cashier), code("forbidden"));
  await assert.rejects(getDocumentTemplateSettings(store, cashier), code("forbidden"));
  await assert.rejects(updatePharmacyIdentity(store, cashier, { name: "محاولة", address: null, phone: null }, latest.version), code("forbidden"));
  assert.equal((await getPharmacyIdentity(store, owner)).name, "صيدلية الشفاء");
});
test("template defaults are available without a settings row; saving and updating is versioned", async () => {
  const { db, store, owner, pharmacyId } = await setup();
  const defaults = await getDocumentTemplateSettings(store, owner);
  assert.equal(defaults.rowVersion, null);
  assert.equal(defaults.value.templates.sale_invoice.paperSize, "a4");
  assert.equal(defaults.value.templates.receipt.paperSize, "receipt_80");
  const changed = defaultDocumentTemplates();
  changed.templates.sale_invoice.style = "modern";
  changed.templates.receipt.footerText = "شكراً لزيارتكم";
  const first = await saveDocumentTemplateSettings(store, owner, changed, null);
  assert.equal(first.changed, true);
  assert.equal(first.state.rowVersion, 1);
  assert.equal(first.state.value.templates.sale_invoice.style, "modern");
  assert.equal(first.state.value.templates.receipt.footerText, "شكراً لزيارتكم");
  const next = defaultDocumentTemplates();
  next.templates.sale_invoice.style = "compact";
  const second = await saveDocumentTemplateSettings(store, owner, next, first.state.rowVersion);
  assert.equal(second.state.rowVersion, 2);
  await assert.rejects(saveDocumentTemplateSettings(store, owner, changed, first.state.rowVersion), code("conflict"));
  const rows = (db.prepare("SELECT key, row_version FROM settings WHERE pharmacy_id = ? AND key = ?").all(pharmacyId, DOCUMENT_TEMPLATE_KEY) as { key: string; row_version: number }[]).map((row) => ({ ...row }));
  assert.deepEqual(rows, [{ key: DOCUMENT_TEMPLATE_KEY, row_version: 2 }]);
  assert.equal((await store.verifyAuditChain({ pharmacyId, system: true })).issues.length, 0);
});
test("template changes need settings.manage and invalid settings never replace the saved value", async () => {
  const { store, owner, userWith } = await setup();
  const initial = await getDocumentTemplateSettings(store, owner);
  const invalid = defaultDocumentTemplates();
  (invalid.templates.sale_invoice as { style: string }).style = "unknown";
  await assert.rejects(saveDocumentTemplateSettings(store, owner, invalid, null), code("template_invalid"));
  const cashier = await userWith("cashier", "cashier");
  await assert.rejects(saveDocumentTemplateSettings(store, cashier, defaultDocumentTemplates(), null), code("forbidden"));
  assert.equal((await getDocumentTemplateSettings(store, owner)).rowVersion, initial.rowVersion);
});
test("corrupt stored template JSON fails closed instead of silently reverting to defaults", async () => {
  const { db, store, owner, pharmacyId } = await setup();
  const first = await saveDocumentTemplateSettings(store, owner, defaultDocumentTemplates(), null);
  assert.equal(first.changed, true);
  db.prepare("UPDATE settings SET value = ? WHERE pharmacy_id = ? AND key = ?").run("{bad json", pharmacyId, DOCUMENT_TEMPLATE_KEY);
  await assert.rejects(getDocumentTemplateSettings(store, owner), code("corrupt"));
});
