import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EMPTY_PHARMACY_IDENTITY_FORM, pharmacyDocumentsWords, pharmacyIdentityErrorField, pharmacyIdentityFormFrom } from "../src/index.ts";
const read = (path: string) => readFileSync(new URL(`../../../apps/mobile/src/${path}`, import.meta.url), "utf8");
const noComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
test("Arabic and English document words have the same complete shape", () => {
  const ar = pharmacyDocumentsWords("ar"); const en = pharmacyDocumentsWords("en");
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ar).sort());
  assert.deepEqual(Object.keys(en.errors).sort(), Object.keys(ar.errors).sort());
  assert.deepEqual(Object.keys(en.styles).sort(), Object.keys(ar.styles).sort());
  assert.deepEqual(Object.keys(en.papers).sort(), Object.keys(ar.papers).sort());
  assert.deepEqual(Object.keys(en.documents).sort(), Object.keys(ar.documents).sort());
  for (const text of [...Object.values(ar.errors), ...Object.values(en.errors)]) assert.ok(text.length > 0);
});
test("identity form helpers clear nullable fields and map field errors", () => {
  assert.deepEqual(EMPTY_PHARMACY_IDENTITY_FORM, { name: "", address: "", phone: "" });
  assert.deepEqual(pharmacyIdentityFormFrom({ name: "P", address: null, phone: "123" }), { name: "P", address: "", phone: "123" });
  assert.equal(pharmacyIdentityErrorField("name_invalid"), "name");
  assert.equal(pharmacyIdentityErrorField("address_invalid"), "address");
  assert.equal(pharmacyIdentityErrorField("phone_invalid"), "phone");
  assert.equal(pharmacyIdentityErrorField("forbidden"), undefined);
});
test("the mobile section checks settings permissions, uses core services and does not render raw errors", () => {
  const screen = noComments(read("PharmacyDocumentsSection.tsx"));
  assert.match(screen, /has\("settings\.view"\)/);
  assert.match(screen, /has\("settings\.manage"\)/);
  assert.match(screen, /getPharmacyIdentity/);
  assert.match(screen, /getDocumentTemplateSettings/);
  assert.match(screen, /updatePharmacyIdentity/);
  assert.match(screen, /saveDocumentTemplateSettings/);
  assert.doesNotMatch(screen, /console\./);
  assert.doesNotMatch(screen, /error\.message/);
  assert.match(read("SignedInScreen.tsx"), /<PharmacyDocumentsSection storage=\{storage\} \/>/);
});
