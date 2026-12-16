import { describe, expect, it } from "vitest";
import {
  DOCUMENT_TEMPLATE_IDS, defaultDocumentTemplates, normalizeDocumentTemplates, normalizePharmacyIdentityInput,
} from "../src/pharmacy-documents.ts";

describe("pharmacy identity", () => {
  it("normalizes the pharmacy name, optional address and Arabic phone digits", () => {
    expect(normalizePharmacyIdentityInput({ name: "  صيدلية   الأمل ", address: " صنعاء  شارع   التحرير ", phone: "٠٧٧٧ ١٢٣ ٤٥٦" }))
      .toEqual({ name: "صيدلية الأمل", address: "صنعاء شارع التحرير", phone: "0777 123 456" });
  });
  it("clears blank optional fields and refuses invalid identity data", () => {
    expect(normalizePharmacyIdentityInput({ name: "صيدلية", address: " ", phone: "" }))
      .toEqual({ name: "صيدلية", address: null, phone: null });
    expect(() => normalizePharmacyIdentityInput({ name: "   " })).toThrow();
    expect(() => normalizePharmacyIdentityInput({ name: "صيدلية", address: "x".repeat(201) })).toThrow();
    expect(() => normalizePharmacyIdentityInput({ name: "صيدلية", phone: "اتصل بي" })).toThrow();
  });
});

describe("document templates", () => {
  it("provides a separate A4 or receipt default for every supported document", () => {
    const value = defaultDocumentTemplates();
    expect(Object.keys(value.templates).sort()).toEqual([...DOCUMENT_TEMPLATE_IDS].sort());
    expect(value.templates.sale_invoice.paperSize).toBe("a4");
    expect(value.templates.receipt.paperSize).toBe("receipt_80");
  });
  it("normalizes footer text and refuses missing, extra or invalid template choices", () => {
    const value = defaultDocumentTemplates();
    value.templates.sale_invoice.footerText = "  شكراً لزيارتكم  ";
    expect(normalizeDocumentTemplates(value).templates.sale_invoice.footerText).toBe("شكراً لزيارتكم");
    const missing = defaultDocumentTemplates();
    delete (missing.templates as Partial<typeof missing.templates>).receipt;
    expect(() => normalizeDocumentTemplates(missing)).toThrow();
    const invalid = defaultDocumentTemplates();
    (invalid.templates.sale_invoice as { style: string }).style = "unknown";
    expect(() => normalizeDocumentTemplates(invalid)).toThrow();
    const long = defaultDocumentTemplates();
    long.templates.sale_invoice.footerText = "x".repeat(241);
    expect(() => normalizeDocumentTemplates(long)).toThrow();
  });
});
