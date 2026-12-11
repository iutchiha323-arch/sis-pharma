export type StorageErrorCode =
  | "unique" | "foreign_key" | "check" | "rule" | "busy"
  | "not_found" | "conflict" | "invalid" | "closed" | "already_setup" | "forbidden" | "unknown";

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  /** For "forbidden": the permission code that was missing (a stable identifier, safe to show). */
  readonly permission: string | undefined;
  constructor(code: StorageErrorCode, message: string, options?: { cause?: unknown; permission?: string }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "StorageError";
    this.code = code;
    this.permission = options?.permission;
  }
}

const RULES =
  /append_only|no_physical_delete|must_start_as_draft|invalid_status_change|posted_record_is_immutable|parent_not_draft|batch_product_mismatch|batch_expired_or_inactive|sale_lines_incomplete|invalid_return|audit_unsigned|audit_chain_broken/;

/** Maps driver errors to stable codes. The message never contains row values. */
export function toStorageError(cause: unknown): StorageError {
  if (cause instanceof StorageError) return cause;
  const text = cause instanceof Error ? cause.message : String(cause);
  const rule = RULES.exec(text)?.[0];
  if (rule) return new StorageError("rule", rule, { cause });
  const code: StorageErrorCode = /UNIQUE constraint/i.test(text) ? "unique"
    : /FOREIGN KEY constraint/i.test(text) ? "foreign_key"
    : /CHECK constraint|NOT NULL constraint|cannot store/i.test(text) ? "check"
    : /database is (locked|busy)/i.test(text) ? "busy"
    : "unknown";
  return new StorageError(code, `storage operation failed (${code})`, { cause });
}
