import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalAuditText, signAuditRow, assertAuditSigner, AUDIT_TEXT_FORMAT,
  type AuditRowFields, type AuditSigner,
} from "../src/index.ts";
// Test only: the real signer of @sis/core. Nothing in src/ imports core.
import { createHmacSigner } from "../../core/src/hmac.ts";

const HEX64 = "ab".repeat(32);
const KEY = "0123456789abcdef".repeat(4);
const base: AuditRowFields = {
  id: "00000000-0000-0000-0000-000000000001",
  pharmacyId: "00000000-0000-0000-0000-0000000000aa",
  seq: 7, userId: "u1", action: "sale.create", entityType: "sale", entityId: "s1",
  outcome: "success", metadata: '{"total":100}', createdAt: 1700000000000,
  createdBy: "u1", originDeviceId: null, prevHmac: HEX64, hmacVersion: 1,
};
const withRow = (extra: Partial<AuditRowFields>): AuditRowFields => ({ ...base, ...extra });
const invalid = (e: unknown) => (e as { code?: string }).code === "invalid";

test("text is deterministic and has a fixed exact shape", () => {
  const t = canonicalAuditText(base);
  assert.equal(t, canonicalAuditText({ ...base }));
  assert.equal(AUDIT_TEXT_FORMAT, 1);
  assert.equal(
    t,
    `sis-audit/1|S36:${base.id}S36:${base.pharmacyId}I7;S2:u1S11:sale.createS4:saleS2:s1S7:successS13:{"total":100}I1700000000000;S2:u1N` +
      `S64:${HEX64}I1;`,
  );
});

test("NULL is different from the empty string, in every nullable field", () => {
  for (const k of ["userId", "entityType", "entityId", "metadata", "createdBy", "originDeviceId"] as const) {
    assert.notEqual(canonicalAuditText(withRow({ [k]: null })), canonicalAuditText(withRow({ [k]: "" })), k);
  }
  assert.throws(() => canonicalAuditText(withRow({ prevHmac: "" })), invalid);
  assert.notEqual(canonicalAuditText(withRow({ prevHmac: null })), canonicalAuditText(base));
});

test("moving text between neighbouring fields changes the text (length prefix)", () => {
  const a = canonicalAuditText(withRow({ action: "ab", entityType: "c" }));
  const b = canonicalAuditText(withRow({ action: "a", entityType: "bc" }));
  assert.notEqual(a, b);
  // a value that looks like a boundary cannot imitate one
  const c = canonicalAuditText(withRow({ action: "x", entityType: "S1:y" }));
  const d = canonicalAuditText(withRow({ action: "xS4:S1:y", entityType: null }));
  assert.notEqual(c, d);
});

test("every signed field changes the text", () => {
  const t = canonicalAuditText(base);
  const changes: Partial<AuditRowFields>[] = [
    { id: "00000000-0000-0000-0000-000000000002" }, { pharmacyId: "00000000-0000-0000-0000-0000000000ab" },
    { seq: 8 }, { userId: "u2" }, { action: "sale.void" }, { entityType: "purchase" }, { entityId: "s2" },
    { outcome: "denied" }, { metadata: '{"total":101}' }, { createdAt: 1700000000001 }, { createdBy: "u2" },
    { originDeviceId: "d1" }, { prevHmac: "cd".repeat(32) }, { hmacVersion: 2 },
  ];
  for (const c of changes) assert.notEqual(canonicalAuditText(withRow(c)), t, Object.keys(c)[0]);
});

test("lengths count UTF-8 bytes: Arabic and emoji", () => {
  const t = canonicalAuditText(withRow({ action: "بيع" })); // 3 letters, 6 bytes
  assert.ok(t.includes("S6:بيع"));
  assert.ok(canonicalAuditText(withRow({ metadata: '{"n":"😀"}' })).includes('S12:{"n":"😀"}')); // emoji = 4 bytes, total 12
});

test("malformed fields are refused with code invalid and never echo the value", () => {
  const secret = "SECRET-VALUE-123";
  const cases: Partial<AuditRowFields>[] = [
    { seq: 0 }, { seq: 1.5 }, { seq: Number.NaN }, { seq: Number.MAX_SAFE_INTEGER + 2 }, { createdAt: 0 }, { hmacVersion: 0 },
    { outcome: secret as never }, { prevHmac: secret }, { prevHmac: "AB".repeat(32) }, { prevHmac: "ab".repeat(31) },
    { action: null as never }, { id: 5 as never }, { action: `${secret}\uD800` }, { entityId: `\uDC00${secret}` },
  ];
  for (const c of cases) {
    assert.throws(() => canonicalAuditText(withRow(c)), (e) => {
      assert.ok(invalid(e));
      assert.ok(!(e as Error).message.includes(secret));
      return true;
    }, JSON.stringify(Object.keys(c)));
  }
  // a well-formed surrogate pair is fine
  assert.doesNotThrow(() => canonicalAuditText(withRow({ action: "a😀b" })));
});

test("signAuditRow signs the canonical text with the signer's version", () => {
  const core = createHmacSigner(KEY);
  const signer: AuditSigner = { version: 3, sign: core };
  const { hmacVersion: _v, ...row } = base;
  const out = signAuditRow(signer, row);
  assert.equal(out.hmacVersion, 3);
  assert.match(out.hmac, /^[0-9a-f]{64}$/);
  assert.equal(out.hmac, core(canonicalAuditText({ ...row, hmacVersion: 3 })));
  // same row, other key or other version: other signature
  assert.notEqual(out.hmac, signAuditRow({ version: 3, sign: createHmacSigner("fe".repeat(32)) }, row).hmac);
  assert.notEqual(out.hmac, signAuditRow({ version: 4, sign: core }, row).hmac);
  // a changed row field breaks the signature
  assert.notEqual(out.hmac, signAuditRow(signer, { ...row, outcome: "failure" }).hmac);
});

test("a bad signer or a bad answer is refused", () => {
  const { hmacVersion: _v, ...row } = base;
  assert.throws(() => assertAuditSigner(null as never), invalid);
  assert.throws(() => assertAuditSigner({ version: 1 } as never), invalid);
  assert.throws(() => assertAuditSigner({ version: 0, sign: () => HEX64 }), invalid);
  assert.throws(() => assertAuditSigner({ version: 1.5, sign: () => HEX64 }), invalid);
  assert.doesNotThrow(() => assertAuditSigner({ version: 1, sign: () => HEX64 }));
  for (const answer of ["", "AB".repeat(32), "ab".repeat(31), 5, null, undefined]) {
    assert.throws(() => signAuditRow({ version: 1, sign: () => answer as never }, row), invalid);
  }
});

test("a signer that throws does not leak: its error passes through unchanged", () => {
  const { hmacVersion: _v, ...row } = base;
  assert.throws(() => signAuditRow({ version: 1, sign: () => { throw new Error("boom"); } }, row), /boom/);
});
