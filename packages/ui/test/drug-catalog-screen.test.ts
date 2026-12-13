// Task 4.7.5. The medicine catalog screen: words in both languages, the pure helpers, the form rules, and how the screens are wired.
// The screens themselves are checked on a device; these tests keep the words, the rules and the wiring from drifting away from the core.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DRUG_FORM_FIELDS, DRUG_FORM_MAX, EMPTY_DRUG_FORM, MANUAL_SOURCE_NAME, NAV_ITEMS, drugDetailRows, drugErrorField, drugErrorOf, drugFormFrom,
  drugFormWords, drugOptionLabel, drugSourceDate, drugSourceLabel, drugWords, isManualDrugSource, parseDrugForm, productCatalogWords, translate,
  type DrugDetailSource,
} from "../src/index.ts";

const core = (p: string) => readFileSync(new URL(`../../core/src/${p}`, import.meta.url), "utf8");
const app = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const unionCodes = (source: string, name: string): string[] => {
  const union = new RegExp(`export type ${name} =([^;]+);`).exec(source)?.[1] ?? "";
  return [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
};

const ENTRY: DrugDetailSource = {
  brandName: "Brand", genericName: null, activeIngredient: "Ingredient", strength: "5 mg", dosageForm: null, packageSize: null,
  manufacturer: null, country: null, barcode: "ABC-1234", classification: null, source: "manual", sourceUpdatedAt: null, status: "active",
};

test("both languages have the same words, the same error codes, and no empty text", () => {
  for (const [ar, en] of [
    [drugWords("ar"), drugWords("en")], [drugFormWords("ar"), drugFormWords("en")], [productCatalogWords("ar"), productCatalogWords("en")],
  ] as const) {
    assert.deepEqual(Object.keys(en), Object.keys(ar));
    for (const [k, v] of Object.entries(ar)) {
      if (typeof v === "string") assert.ok(v.trim() !== "" && String((en as Record<string, unknown>)[k]).trim() !== "", k);
      else assert.deepEqual(Object.keys((en as Record<string, Record<string, string>>)[k] ?? {}), Object.keys(v), k);
    }
  }
  for (const text of [...Object.values(drugFormWords("ar").errors), ...Object.values(drugFormWords("en").errors),
    ...Object.values(productCatalogWords("ar").errors), ...Object.values(productCatalogWords("en").errors)]) assert.ok(text.length > 0);
});

test("every error the core can give has a message", () => {
  const manage = unionCodes(core("drug-catalog-manage.ts"), "DrugManageErrorCode");
  const link = unionCodes(core("product-catalog-link.ts"), "ProductCatalogLinkErrorCode");
  assert.ok(manage.length >= 12 && link.length >= 8);
  for (const c of manage) assert.ok(drugFormWords("ar").errors[c] && drugFormWords("en").errors[c], c);
  for (const c of link) assert.ok(productCatalogWords("ar").errors[c] && productCatalogWords("en").errors[c], c);
});

test("the form and the source name agree with the core", () => {
  assert.match(core("drug-catalog-manage.ts"), new RegExp(`MANUAL_SOURCE = "${MANUAL_SOURCE_NAME}"`));
  const block = /DRUG_FIELD_MAX = \{([^}]+)\}/.exec(core("drug-catalog-manage.ts"))?.[1] ?? "";
  for (const f of DRUG_FORM_FIELDS) {
    assert.equal(Number(new RegExp(`${f}:\\s*(\\d+)`).exec(block)?.[1]), DRUG_FORM_MAX[f], f);
  }
  assert.equal(DRUG_FORM_FIELDS.length, 10);
});

test("the catalog has its own section in the navigation, with words in both languages", () => {
  assert.ok(NAV_ITEMS.some((i) => i.id === "drugs"));
  assert.equal(translate("ar", "nav.drugs"), drugWords("ar").title);
  assert.equal(translate("en", "nav.drugs"), "Drug catalog");
});

test("the source: hand-made entries say they are not verified, any other source is shown as stored", () => {
  assert.equal(isManualDrugSource("manual"), true);
  assert.equal(isManualDrugSource("Some Registry"), false);
  assert.equal(drugSourceLabel("ar", "manual"), drugWords("ar").sourceManual);
  assert.equal(drugSourceLabel("en", "manual"), drugWords("en").sourceManual);
  assert.equal(drugSourceLabel("ar", "Some Registry"), "Some Registry");
  assert.equal(drugSourceDate(1700000000), "2023-11-14");
  for (const bad of [null, 0, -5, Number.NaN, Number.POSITIVE_INFINITY, 1e20]) assert.equal(drugSourceDate(bad), null, String(bad));
});

test("an entry shows every field in a fixed order; an empty field says it was not entered and nothing is made up", () => {
  const rows = drugDetailRows("en", ENTRY);
  assert.deepEqual(rows.map((r) => r.key), [
    "brandName", "genericName", "activeIngredient", "strength", "dosageForm", "packageSize", "manufacturer", "country", "barcode",
    "classification", "source", "sourceUpdated", "status",
  ]);
  const by = (k: string) => rows.find((r) => r.key === k)!;
  assert.deepEqual([by("genericName").value, by("genericName").missing], [drugWords("en").notGiven, true]);
  assert.deepEqual([by("brandName").value, by("brandName").missing], ["Brand", false]);
  assert.equal(by("source").value, drugWords("en").sourceManual);
  assert.equal(by("sourceUpdated").missing, true);
  assert.equal(by("status").value, "Active");
  assert.ok(by("barcode").value.includes("ABC-1234") && by("barcode").value !== "ABC-1234", "the barcode is kept in one left-to-right run");
  assert.equal(drugDetailRows("ar", { ...ENTRY, status: "inactive" }).find((r) => r.key === "status")?.value, "معطّل");
  assert.equal(drugDetailRows("en", { ...ENTRY, genericName: "   " }).find((r) => r.key === "genericName")?.missing, true);
});

test("the picker line is the brand name plus the strength and form it really has", () => {
  assert.equal(drugOptionLabel({ brandName: "B", strength: "5 mg", dosageForm: "Tablet" }), "B · 5 mg · Tablet");
  assert.equal(drugOptionLabel({ brandName: "B", strength: null, dosageForm: "" }), "B");
});

test("the form: only the brand name is required, blanks stay empty, nothing is filled in, no source is sent", () => {
  const empty = EMPTY_DRUG_FORM();
  assert.deepEqual(parseDrugForm(empty), { ok: false, code: "brand_invalid", field: "brandName" });
  assert.deepEqual(parseDrugForm({ ...empty, brandName: "   " }), { ok: false, code: "brand_invalid", field: "brandName" });
  const only = parseDrugForm({ ...empty, brandName: "Brand" });
  assert.deepEqual(only, { ok: true, value: {
    brandName: "Brand", genericName: null, activeIngredient: null, strength: null, dosageForm: null, packageSize: null,
    manufacturer: null, country: null, barcode: null, classification: null,
  } });
  const full = parseDrugForm({ ...empty, brandName: "Brand", strength: "5 mg", barcode: " ABC-1234 ", genericName: "  " });
  assert.ok(full.ok);
  if (full.ok) {
    assert.equal(full.value.strength, "5 mg");
    assert.equal(full.value.barcode, " ABC-1234 ", "cleaning is the core's job, so both sides agree on one rule");
    assert.equal(full.value.genericName, null);
    assert.ok(!("source" in full.value) && !("status" in full.value));
  }
});

test("an entry becomes form values and back without changing anything", () => {
  const values = drugFormFrom(ENTRY);
  assert.equal(values.genericName, "");
  assert.equal(values.brandName, "Brand");
  const parsed = parseDrugForm(values);
  assert.ok(parsed.ok);
  if (parsed.ok) {
    assert.equal(parsed.value.activeIngredient, "Ingredient");
    assert.equal(parsed.value.genericName, null);
    assert.equal(parsed.value.dosageForm, null);
  }
});

test("an error goes to its field: the field the core named, else the one its code implies", () => {
  assert.equal(drugErrorField("field_invalid", "strength"), "strength");
  assert.equal(drugErrorField("field_invalid", "nonsense"), undefined);
  assert.equal(drugErrorField("brand_invalid"), "brandName");
  assert.equal(drugErrorField("duplicate"), "brandName");
  assert.equal(drugErrorField("barcode_taken"), "barcode");
  assert.equal(drugErrorField("barcode_invalid"), "barcode");
  for (const c of ["conflict", "forbidden", "failed", "not_manual", "not_found"]) assert.equal(drugErrorField(c), undefined, c);
  assert.deepEqual(drugErrorOf({ code: "field_invalid", field: "country", message: "secret typed text" }), { code: "field_invalid", field: "country" });
  assert.deepEqual(drugErrorOf(new Error("secret typed text")), { code: "failed", field: undefined });
  assert.deepEqual(drugErrorOf(null), { code: "failed", field: undefined });
});

test("the new screens are wired to the core, the permissions and the product form", () => {
  const screen = app("DrugCatalogScreen.tsx");
  for (const name of ["searchDrugCatalog", "getDrugCatalogEntry", "drugs.manage", "DataList", "DrugDetailView", "DrugForm"]) assert.match(screen, new RegExp(name), name);
  assert.match(screen, /canManage && panel\.name === "closed"/, "the add button exists only for a person who may manage");
  const form = app("DrugForm.tsx");
  assert.match(form, /createDrugEntry\(/);
  assert.match(form, /updateDrugEntry\(/);
  assert.match(form, /expectedVersion: entry\.rowVersion/, "an edit quotes the version the person saw");
  assert.doesNotMatch(noComments(form), /\bsource\b/, "the form never sends a source: the core sets it");
  const detail = app("DrugDetailView.tsx");
  assert.match(detail, /setDrugEntryStatus\(/);
  assert.match(detail, /isManualDrugSource\(entry\.source\)/, "only a hand-made entry can be edited by hand");
  assert.doesNotMatch(noComments(detail), /\bdelete/i, "an entry is made inactive, never deleted");
  const section = app("ProductCatalogSection.tsx");
  for (const name of ["getProductCatalogLink", "linkProductToCatalogEntry", "unlinkProductFromCatalogEntry", "link\\.productVersion"]) assert.match(section, new RegExp(name), name);
  assert.match(section, /status: "active"/, "the picker offers active entries only");
  assert.match(app("ProductForm.tsx"), /<ProductCatalogSection\b/);
  assert.match(app("ProductsScreen.tsx"), /onProductChanged=/);
  assert.match(app("SignedInScreen.tsx"), /section === "drugs"/);
});

test("the catalog stays separate from stock: the new screens use no inventory, batch or sale function and write nothing but what they are for", () => {
  for (const f of ["DrugCatalogScreen.tsx", "DrugDetailView.tsx", "DrugForm.tsx", "ProductCatalogSection.tsx"]) {
    const code = noComments(app(f));
    assert.doesNotMatch(code, /\b(?:batch|inventory|movement|balance|fefo|sale)\w*\s*\(/i, f);
    assert.doesNotMatch(code, /from "@sis\/core"[\s\S]*?(?:batch|inventory)/i, f);
  }
});

test("the new screens show fixed words only, keep their words in @sis/ui, log nothing and store nothing in the browser", () => {
  for (const f of ["DrugCatalogScreen.tsx", "DrugDetailView.tsx", "DrugForm.tsx", "ProductCatalogSection.tsx"]) {
    const code = noComments(app(f));
    assert.doesNotMatch(code, /[\u0621-\u064A]/, `${f}: no hand-written Arabic`);
    assert.doesNotMatch(code, /\bconsole\s*\./, f);
    assert.doesNotMatch(code, /\b(?:localStorage|sessionStorage|AsyncStorage)\b/, f);
    assert.doesNotMatch(code, /\.message\b/, `${f}: no exception text is shown`);
  }
});
