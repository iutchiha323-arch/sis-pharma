// Task 2.8.3.1. Checks the signed chain of audit rows of ONE pharmacy. Pure: no database, no clock, no key storage.
// The caller reads the rows (in order of `seq`, oldest first) and passes the signer(s); reading from the database is 2.8.3.2.
// It recomputes every HMAC from the stored fields, checks that every row points to the hmac of the row before it,
// and that `seq` runs without gaps. It never changes anything and never throws for a tampered row: a bad row is a finding.
//
// KNOWN LIMIT (handled by 2.8.3.3): rows removed from the END of the chain leave a chain that is still valid.
// Another limit: whoever holds the signing key can re-sign a rewritten history. The database triggers (0004) and the
// key's safe storage (2.9.1) are what keep that hard; this check cannot.
//
// Findings carry only a stable code, the `seq` and the row `id`: never a field value, a message from the row, or a key.
import { StorageError } from "./errors.ts";
import { assertAuditSigner, canonicalAuditText, type AuditRowFields, type AuditSigner } from "./audit-canonical.ts";

/** A row of `audit_events` as the checker needs it. `hmac` and `hmacVersion` are null for rows written before signing existed. */
export type AuditChainRow = Omit<AuditRowFields, "hmacVersion"> & {
  hmac: string | null;
  hmacVersion: number | null;
};

export const AUDIT_CHAIN_ISSUE_CODES = [
  "wrong_pharmacy",        // the row belongs to another pharmacy than the one being checked
  "row_malformed",         // a field has an impossible value (wrong type, bad outcome, lone surrogate...), or hmac without hmacVersion
  "seq_gap",               // `seq` jumps forward: rows are missing before this one
  "seq_out_of_order",      // `seq` is not larger than the one before: reordered or duplicated rows
  "unsigned_after_signed", // an unsigned row after a signed one: the signature was removed (old rows are only allowed BEFORE the first signed row)
  "hmac_malformed",        // `hmac` is not 64 lowercase hex characters
  "unknown_key_version",   // no signer was given for this row's `hmacVersion`, so its signature cannot be checked
  "prev_hmac_mismatch",    // `prev_hmac` is not the hmac of the row before (null for the first signed row)
  "hmac_invalid",          // the stored fields do not match the signature: the row was changed, or signed with another key
] as const;
export type AuditChainIssueCode = (typeof AUDIT_CHAIN_ISSUE_CODES)[number];

export interface AuditChainIssue {
  code: AuditChainIssueCode;
  /** `seq` of the row as stored (a safe integer), or null if it is not one. */
  seq: number | null;
  /** `id` of the row, or null if it is not text. */
  id: string | null;
}

/** Where a check stops and the next batch continues. Pass `report.next` as `start` for the following rows. */
export interface AuditChainState {
  /** The `seq` the next row must have. */
  nextSeq: number;
  /** The hmac the next signed row must carry in `prev_hmac` (null before the first signed row). */
  prevHmac: string | null;
  /** True once a signed row has been seen: from then on every row must be signed. */
  sawSigned: boolean;
}

export interface AuditChainOptions {
  /** The pharmacy whose chain this is. Every row must belong to it. */
  pharmacyId: string;
  /** Where to start. Default: the beginning of a chain (`nextSeq` 1, no previous hmac, no signed row seen). */
  start?: AuditChainState;
  /** Findings kept in the report (default 100). `issuesTotal` always counts all of them. */
  maxIssues?: number;
}

export interface AuditChainReport {
  /** True only if there is no finding at all. */
  ok: boolean;
  /** Rows examined. */
  checked: number;
  /** How many of them carry a signature, and how many are old unsigned rows. */
  signed: number;
  unsigned: number;
  issues: AuditChainIssue[];
  issuesTotal: number;
  /** Continuation point for the next batch. */
  next: AuditChainState;
}

export const AUDIT_CHAIN_DEFAULT_MAX_ISSUES = 100;

const HEX64 = /^[0-9a-f]{64}$/;

// Messages never contain field values: they may hold personal or pharmacy data.
const bad = (what: string): StorageError => new StorageError("invalid", `invalid audit check: ${what}`);

/** Compares two hex strings without stopping at the first difference. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function signerTable(signers: AuditSigner | readonly AuditSigner[]): Map<number, AuditSigner> {
  const list = Array.isArray(signers) ? (signers as readonly AuditSigner[]) : [signers as AuditSigner];
  if (list.length === 0) throw bad("at least one signer is required");
  const table = new Map<number, AuditSigner>();
  for (const signer of list) {
    assertAuditSigner(signer);
    if (table.has(signer.version)) throw bad("two signers with the same version");
    table.set(signer.version, signer);
  }
  return table;
}

function checkedStart(start: AuditChainState | undefined): AuditChainState {
  if (start === undefined) return { nextSeq: 1, prevHmac: null, sawSigned: false };
  if (typeof start !== "object" || start === null) throw bad("start must be an object");
  if (!Number.isSafeInteger(start.nextSeq) || start.nextSeq < 1) throw bad("start.nextSeq must be an integer >= 1");
  if (start.prevHmac !== null && !(typeof start.prevHmac === "string" && HEX64.test(start.prevHmac))) throw bad("start.prevHmac must be 64 lowercase hex or null");
  if (typeof start.sawSigned !== "boolean") throw bad("start.sawSigned must be true or false");
  return { nextSeq: start.nextSeq, prevHmac: start.prevHmac, sawSigned: start.sawSigned };
}

/**
 * Checks `rows` (one pharmacy, oldest first). `signers` is the signer of the current key, or all signers still needed
 * to check older rows (one per `hmacVersion`). Throws StorageError("invalid") only for wrong ARGUMENTS (bad signer, bad options,
 * a signer that fails); a tampered or malformed ROW never throws, it becomes a finding in the report.
 */
export function verifyAuditChain(
  rows: readonly AuditChainRow[],
  signers: AuditSigner | readonly AuditSigner[],
  options: AuditChainOptions,
): AuditChainReport {
  if (!Array.isArray(rows)) throw bad("rows must be a list");
  if (typeof options !== "object" || options === null) throw bad("options must be an object");
  if (typeof options.pharmacyId !== "string" || options.pharmacyId.length === 0) throw bad("pharmacyId is required");
  const maxIssues = options.maxIssues ?? AUDIT_CHAIN_DEFAULT_MAX_ISSUES;
  if (!Number.isSafeInteger(maxIssues) || maxIssues < 1) throw bad("maxIssues must be an integer >= 1");
  const table = signerTable(signers);
  const state = checkedStart(options.start);

  const issues: AuditChainIssue[] = [];
  let issuesTotal = 0;
  let signed = 0;
  let unsigned = 0;

  for (const row of rows) {
    const rec = (row ?? {}) as Partial<Record<keyof AuditChainRow, unknown>>;
    const seq = typeof rec.seq === "number" && Number.isSafeInteger(rec.seq) ? rec.seq : null;
    const id = typeof rec.id === "string" ? rec.id : null;
    const report = (code: AuditChainIssueCode): void => {
      issuesTotal += 1;
      if (issues.length < maxIssues) issues.push({ code, seq, id });
    };

    if (rec.pharmacyId !== options.pharmacyId) report("wrong_pharmacy");

    // Position in the chain. After a problem the expectation moves on from THIS row, so one change gives one local finding.
    if (seq === null || seq < 1) report("row_malformed");
    else if (seq > state.nextSeq) report("seq_gap");
    else if (seq < state.nextSeq) report("seq_out_of_order");

    const hmac = rec.hmac;
    if (hmac === null || hmac === undefined) {
      unsigned += 1;
      if (state.sawSigned) report("unsigned_after_signed");
      if (rec.hmacVersion !== null && rec.hmacVersion !== undefined) report("row_malformed");
    } else {
      signed += 1;
      const version = rec.hmacVersion;
      if (typeof hmac !== "string" || !HEX64.test(hmac)) {
        report("hmac_malformed");
      } else if (typeof version !== "number" || !Number.isSafeInteger(version)) {
        report("row_malformed");
      } else {
        const signer = table.get(version);
        if (signer === undefined) {
          report("unknown_key_version");
        } else {
          // The link to the row before: the first signed row has none (old unsigned rows may come before it).
          const prev = rec.prevHmac;
          const expectedPrev = state.sawSigned ? state.prevHmac : null;
          if (prev === undefined || (prev !== null && typeof prev !== "string") || (prev === null) !== (expectedPrev === null) ||
              (prev !== null && expectedPrev !== null && !sameText(prev, expectedPrev))) {
            report("prev_hmac_mismatch");
          }
          let text: string | null = null;
          try {
            text = canonicalAuditText({ ...(rec as unknown as AuditRowFields), hmacVersion: version });
          } catch (error) {
            if (!(error instanceof StorageError)) throw error;
            report("row_malformed");
          }
          if (text !== null) {
            let expected: unknown;
            try {
              expected = signer.sign(text);
            } catch {
              throw new StorageError("invalid", "audit signing failed"); // no cause: it could carry key material
            }
            if (typeof expected !== "string" || !HEX64.test(expected)) throw bad("signer must return 64 lowercase hex characters");
            if (!sameText(expected, hmac)) report("hmac_invalid");
          }
        }
      }
      state.sawSigned = true;
      // The next row must point to what is STORED here (even if this row was bad), so a changed row is reported once.
      if (typeof hmac === "string" && HEX64.test(hmac)) state.prevHmac = hmac;
    }
    state.nextSeq = (seq === null || seq < 1 ? state.nextSeq : seq) + 1;
  }

  return { ok: issuesTotal === 0, checked: rows.length, signed, unsigned, issues, issuesTotal, next: state };
}
