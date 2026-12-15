// Task 4.24.4.1. Pure UI policy for the sales-history list. Core/storage still enforce every read.
import { salesHistoryWords } from "./sales-history.ts";
import type { AppLanguage } from "./rtl.ts";

export interface SalesHistoryGrantedPermissions {
  has(permission: string): boolean;
}

/** A user can read only their sales or all sellers' sales; the storage policy narrows sales.view to the caller. */
export function salesHistoryCanView(granted: SalesHistoryGrantedPermissions): boolean {
  return granted.has("sales.view") || granted.has("sales.view_all");
}

/** Maps only stable error codes to fixed words. Raw exception text is never shown. */
export function salesHistoryLoadErrorMessage(code: string | undefined, language: AppLanguage): string {
  const errors = salesHistoryWords(language).errors;
  if (typeof code === "string" && Object.hasOwn(errors, code)) {
    return errors[code as keyof typeof errors];
  }
  return errors.failed;
}
