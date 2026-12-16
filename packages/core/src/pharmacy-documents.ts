// Task 5.1: pharmacy identity and shared document-template preferences.
// This module stores configuration only. It does not render PDFs, print documents or create financial records.
type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
interface Reader {
  get(table: string, id: string): Promise<Row | undefined>;
  list(table: string, options?: { where?: Record<string, string | number | null>; limit?: number }): Promise<Row[]>;
  require(permission: string): void;
}
interface Writer extends Reader {
  insert(table: string, values: Row): Promise<string>;
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
export interface PharmacyDocumentsStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export type PharmacyDocumentsErrorCode =
  | "name_invalid" | "address_invalid" | "phone_invalid" | "template_invalid"
  | "not_found" | "conflict" | "forbidden" | "corrupt" | "failed";
export class PharmacyDocumentsError extends Error {
  readonly code: PharmacyDocumentsErrorCode;
  constructor(code: PharmacyDocumentsErrorCode) {
    super(`pharmacy documents error: ${code}`);
    this.name = "PharmacyDocumentsError";
    this.code = code;
  }
}
const fail = (code: PharmacyDocumentsErrorCode): PharmacyDocumentsError => new PharmacyDocumentsError(code);
const storageFailure = (error: unknown): PharmacyDocumentsError => {
  const code = (error as { code?: unknown } | null)?.code;
  return fail(code === "forbidden" ? "forbidden" : code === "conflict" ? "conflict" : code === "not_found" ? "not_found" : "failed");
};

export interface PharmacyIdentityInput {
  name: string;
  address: string | null;
  phone: string | null;
}
export interface PharmacyIdentity extends PharmacyIdentityInput {
  id: string;
  currencyCode: string;
  version: number;
}
const control = /[\p{Cc}\p{Cf}]/u;
function requiredText(value: unknown, max: number): string {
  if (typeof value !== "string") throw fail("name_invalid");
  const text = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if ([...text].length < 1 || [...text].length > max || control.test(text)) throw fail("name_invalid");
  return text;
}
function optionalAddress(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw fail("address_invalid");
  const text = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (text === "") return null;
  if ([...text].length > 200 || control.test(text)) throw fail("address_invalid");
  return text;
}
const latinDigits = (text: string): string => text
  .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
  .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
function optionalPhone(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw fail("phone_invalid");
  const text = latinDigits(value.normalize("NFKC")).replace(/\s+/gu, " ").trim();
  if (text === "") return null;
  const digits = text.replace(/\D/gu, "").length;
  if (text.length > 30 || digits < 3 || digits > 20 || !/^\+?[0-9][0-9 ()\-.]*$/u.test(text)) throw fail("phone_invalid");
  return text;
}
export function normalizePharmacyIdentityInput(input: unknown): PharmacyIdentityInput {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw fail("name_invalid");
  const value = input as Record<string, unknown>;
  return { name: requiredText(value["name"], 120), address: optionalAddress(value["address"]), phone: optionalPhone(value["phone"]) };
}
function toIdentity(row: Row): PharmacyIdentity {
  const id = row["id"];
  const name = row["name"];
  const currency = row["currency_code"];
  const version = Number(row["row_version"]);
  if (typeof id !== "string" || typeof name !== "string" || typeof currency !== "string" || !Number.isSafeInteger(version) || version < 1) {
    throw fail("corrupt");
  }
  return {
    id,
    name,
    address: row["address"] === null || row["address"] === undefined ? null : String(row["address"]),
    phone: row["phone"] === null || row["phone"] === undefined ? null : String(row["phone"]),
    currencyCode: currency,
    version,
  };
}
export async function getPharmacyIdentity(store: PharmacyDocumentsStore, scope: Scope): Promise<PharmacyIdentity> {
  let row: Row | undefined;
  try {
    row = await store.read(scope, async (reader) => {
      reader.require("settings.view");
      return reader.get("pharmacies", scope.pharmacyId);
    });
  } catch (error) { throw storageFailure(error); }
  if (!row) throw fail("not_found");
  return toIdentity(row);
}
export async function updatePharmacyIdentity(
  store: PharmacyDocumentsStore,
  scope: Scope,
  input: unknown,
  expectedVersion: number,
): Promise<{ changed: boolean; identity: PharmacyIdentity }> {
  const normalized = normalizePharmacyIdentityInput(input);
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw fail("conflict");
  let reason: PharmacyDocumentsError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        tx.require("settings.manage");
        const row = await tx.get("pharmacies", scope.pharmacyId);
        if (!row) throw fail("not_found");
        const current = toIdentity(row);
        if (current.version !== expectedVersion) throw fail("conflict");
        const patch: Row = {};
        const changed: string[] = [];
        if (current.name !== normalized.name) { patch["name"] = normalized.name; changed.push("name"); }
        if (current.address !== normalized.address) { patch["address"] = normalized.address; changed.push("address"); }
        if (current.phone !== normalized.phone) { patch["phone"] = normalized.phone; changed.push("phone"); }
        if (changed.length === 0) return { changed: false, identity: current };
        await tx.update("pharmacies", scope.pharmacyId, patch, expectedVersion);
        const updated = await tx.get("pharmacies", scope.pharmacyId);
        if (!updated) throw fail("not_found");
        const identity = toIdentity(updated);
        await tx.audit({
          action: "pharmacy.identity.update", entityType: "pharmacy", entityId: scope.pharmacyId,
          metadata: { fields: changed.sort().join(",") },
        });
        return { changed: true, identity };
      } catch (error) {
        if (error instanceof PharmacyDocumentsError) reason = error;
        throw error;
      }
    }, { action: "pharmacy.identity.update", entityType: "pharmacy" });
  } catch (error) {
    if (reason) throw reason;
    throw storageFailure(error);
  }
}

export const DOCUMENT_TEMPLATE_KEY = "documents.templates.v1" as const;
export const DOCUMENT_TEMPLATE_IDS = [
  "sale_invoice", "purchase_invoice", "sale_return", "purchase_return", "receipt", "cash_voucher",
] as const;
export type DocumentTemplateId = (typeof DOCUMENT_TEMPLATE_IDS)[number];
export const DOCUMENT_TEMPLATE_STYLES = ["classic", "modern", "compact"] as const;
export type DocumentTemplateStyle = (typeof DOCUMENT_TEMPLATE_STYLES)[number];
export const DOCUMENT_PAPER_SIZES = ["a4", "receipt_80"] as const;
export type DocumentPaperSize = (typeof DOCUMENT_PAPER_SIZES)[number];
export interface DocumentTemplate {
  style: DocumentTemplateStyle;
  paperSize: DocumentPaperSize;
  showAddress: boolean;
  showPhone: boolean;
  footerText: string | null;
}
export interface DocumentTemplates {
  version: 1;
  templates: Record<DocumentTemplateId, DocumentTemplate>;
}
export interface DocumentTemplateState {
  value: DocumentTemplates;
  /** null means the pharmacy has not customized templates and defaults are in use. */
  rowVersion: number | null;
}
const makeTemplate = (paperSize: DocumentPaperSize, style: DocumentTemplateStyle): DocumentTemplate => ({
  paperSize, style, showAddress: true, showPhone: true, footerText: null,
});
export function defaultDocumentTemplates(): DocumentTemplates {
  return {
    version: 1,
    templates: {
      sale_invoice: makeTemplate("a4", "classic"),
      purchase_invoice: makeTemplate("a4", "classic"),
      sale_return: makeTemplate("a4", "classic"),
      purchase_return: makeTemplate("a4", "classic"),
      receipt: makeTemplate("receipt_80", "compact"),
      cash_voucher: makeTemplate("receipt_80", "compact"),
    },
  };
}
function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function cleanFooter(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw fail("template_invalid");
  const text = value.normalize("NFC").replace(/\r\n?/gu, "\n").split("\n")
    .map((line) => line.replace(/[\t ]+/gu, " ").trim()).join("\n").trim();
  if ([...text].length > 240 || control.test(text.replace(/\n/gu, ""))) throw fail("template_invalid");
  return text === "" ? null : text;
}
export function normalizeDocumentTemplates(input: unknown): DocumentTemplates {
  if (!plainObject(input) || input["version"] !== 1 || !plainObject(input["templates"])) throw fail("template_invalid");
  const supplied = input["templates"];
  const keys = Object.keys(supplied).sort();
  const expected = [...DOCUMENT_TEMPLATE_IDS].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) throw fail("template_invalid");
  const templates = {} as Record<DocumentTemplateId, DocumentTemplate>;
  for (const id of DOCUMENT_TEMPLATE_IDS) {
    const item = supplied[id];
    if (!plainObject(item)) throw fail("template_invalid");
    const style = item["style"];
    const paperSize = item["paperSize"];
    const showAddress = item["showAddress"];
    const showPhone = item["showPhone"];
    if (!(DOCUMENT_TEMPLATE_STYLES as readonly unknown[]).includes(style) ||
        !(DOCUMENT_PAPER_SIZES as readonly unknown[]).includes(paperSize) ||
        typeof showAddress !== "boolean" || typeof showPhone !== "boolean") throw fail("template_invalid");
    const allowed = ["style", "paperSize", "showAddress", "showPhone", "footerText"];
    if (Object.keys(item).some((key) => !allowed.includes(key)) || !Object.hasOwn(item, "footerText")) throw fail("template_invalid");
    templates[id] = {
      style: style as DocumentTemplateStyle,
      paperSize: paperSize as DocumentPaperSize,
      showAddress,
      showPhone,
      footerText: cleanFooter(item["footerText"]),
    };
  }
  return { version: 1, templates };
}
function parseStoredTemplates(value: unknown): DocumentTemplates {
  if (typeof value !== "string") throw fail("corrupt");
  try { return normalizeDocumentTemplates(JSON.parse(value) as unknown); }
  catch { throw fail("corrupt"); }
}
function toTemplateState(row: Row | undefined): DocumentTemplateState {
  if (!row) return { value: defaultDocumentTemplates(), rowVersion: null };
  const version = Number(row["row_version"]);
  if (!Number.isSafeInteger(version) || version < 1) throw fail("corrupt");
  return { value: parseStoredTemplates(row["value"]), rowVersion: version };
}
export async function getDocumentTemplateSettings(store: PharmacyDocumentsStore, scope: Scope): Promise<DocumentTemplateState> {
  let rows: Row[];
  try {
    rows = await store.read(scope, async (reader) => {
      reader.require("settings.view");
      return reader.list("settings", { where: { key: DOCUMENT_TEMPLATE_KEY }, limit: 2 });
    });
  } catch (error) { throw storageFailure(error); }
  if (rows.length > 1) throw fail("corrupt");
  return toTemplateState(rows[0]);
}
export async function saveDocumentTemplateSettings(
  store: PharmacyDocumentsStore,
  scope: Scope,
  input: unknown,
  expectedRowVersion: number | null,
): Promise<{ changed: boolean; state: DocumentTemplateState }> {
  const normalized = normalizeDocumentTemplates(input);
  if (expectedRowVersion !== null && (!Number.isSafeInteger(expectedRowVersion) || expectedRowVersion < 1)) throw fail("conflict");
  let reason: PharmacyDocumentsError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        tx.require("settings.manage");
        const rows = await tx.list("settings", { where: { key: DOCUMENT_TEMPLATE_KEY }, limit: 2 });
        if (rows.length > 1) throw fail("corrupt");
        const currentRow = rows[0];
        const current = toTemplateState(currentRow);
        if (current.rowVersion !== expectedRowVersion) throw fail("conflict");
        if (JSON.stringify(current.value) === JSON.stringify(normalized)) return { changed: false, state: current };
        let id: string;
        if (currentRow) {
          id = String(currentRow["id"]);
          try { await tx.update("settings", id, { value: JSON.stringify(normalized) }, current.rowVersion ?? undefined); }
          catch (error) { if ((error as { code?: unknown } | null)?.code === "conflict") throw fail("conflict"); throw error; }
        } else {
          id = await tx.insert("settings", { key: DOCUMENT_TEMPLATE_KEY, value: JSON.stringify(normalized) });
        }
        const saved = await tx.get("settings", id);
        if (!saved) throw fail("not_found");
        const state = toTemplateState(saved);
        await tx.audit({
          action: "documents.templates.update", entityType: "document_templates", entityId: id,
          metadata: { templateCount: String(DOCUMENT_TEMPLATE_IDS.length) },
        });
        return { changed: true, state };
      } catch (error) {
        if (error instanceof PharmacyDocumentsError) reason = error;
        throw error;
      }
    }, { action: "documents.templates.update", entityType: "document_templates" });
  } catch (error) {
    if (reason) throw reason;
    throw storageFailure(error);
  }
}
