#!/usr/bin/env bash
# SIS PHARMA — 4.24.4.1 only: shared UI permission/error helpers for sales history.
# This part does not create mobile screens or navigation. No sale mutation/schema/SPEC changes.
set -Eeuo pipefail
umask 077

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo 'ERROR: شغّل السكربت من داخل مستودع SIS PHARMA (Git).'; exit 1; }
cd "$ROOT"
SELF="$(basename -- "${BASH_SOURCE[0]}")"
STAMP="$(date +%Y%m%d-%H%M%S)"
LOG="/tmp/sis-pharma-4.24.4.1-${STAMP}.log"
STAGE="$(mktemp -d /tmp/sis-pharma-42441.XXXXXX)"
PENDING_TMP=""
INSTALLED=0
SPEC_HASH=""
TARGETS=(packages/ui/src/sales-history-screen.ts packages/ui/test/sales-history-screen.test.ts packages/ui/src/index.ts docs/ARCHITECTURE.md)

restore_on_failure() {
  local code=$?
  if [[ $code -ne 0 && $INSTALLED -eq 1 ]]; then
    echo 'إعادة ملفات 4.24.4.1 إلى حالة HEAD لأن الفحوصات لم تكتمل...'
    git reset -q HEAD -- "${TARGETS[@]}" 2>/dev/null || true
    for path in "${TARGETS[@]}"; do
      if git cat-file -e "HEAD:$path" 2>/dev/null; then
        git show "HEAD:$path" > "$STAGE/restore.tmp"
        mkdir -p "$(dirname "$path")"
        cp "$STAGE/restore.tmp" "$path"
      else
        rm -f -- "$path"
      fi
    done
  fi
  if [[ $code -eq 0 ]]; then echo 'SUCCESS: اكتمل 4.24.4.1 (أساسيات الصلاحيات ورسائل الأخطاء) وحُفظت بـ commit.';
  else echo 'STOPPED: لم تكتمل 4.24.4.1. راجع السجل ولم يُترك commit جزئي.'; fi
  echo "سجل التنفيذ: $LOG"
  [[ -z "$PENDING_TMP" ]] || rm -f -- "$PENDING_TMP"
  rm -rf -- "$STAGE"
  exit "$code"
}
trap restore_on_failure EXIT

run() {
  echo; printf '+ '; printf '%q ' "$@"; echo
  timeout --signal=INT --kill-after=15s 240s "$@" 2>&1 | tee -a "$LOG"
}

for required in package.json pnpm-lock.yaml docs/SPEC.md docs/ARCHITECTURE.md packages/ui/src/sales-history.ts packages/ui/src/index.ts packages/ui/test packages/core/src/sales-history.ts packages/core/src/sales-detail.ts; do
  [[ -e "$required" ]] || { echo "ERROR: الملف المطلوب غير موجود: $required"; exit 1; }
done
for marker in \
  '^### 4\.24\.1 — sales history query (CORE READ MODEL ONLY)$' \
  '^### 4\.24\.2 — individual sale detail (CORE READ MODEL ONLY)$' \
  '^### 4\.24\.3 — sales-history words and display helpers (PURE UI SUPPORT)$'; do
  grep -q "$marker" docs/ARCHITECTURE.md || { echo 'ERROR: أكمل 4.24.1 و4.24.2 و4.24.3 أولاً.'; exit 1; }
done
if grep -q '^### 4\.24\.4\.' docs/ARCHITECTURE.md; then echo 'ERROR: توجد فقرة سابقة لـ 4.24.4؛ لن نكررها.'; exit 1; fi

node -e 'const p=require("./package.json"); if(p.name!=="sis-pharma" || !String(p.packageManager||"").startsWith("pnpm@")) process.exit(1)' || { echo 'ERROR: هذا ليس جذر SIS PHARMA المتوقع.'; exit 1; }
command -v node >/dev/null || { echo 'ERROR: Node.js غير موجود.'; exit 1; }
node -e 'if(Number(process.versions.node.split(".")[0])<22) process.exit(1)' || { echo 'ERROR: يلزم Node.js 22 أو أحدث.'; exit 1; }
command -v timeout >/dev/null || { echo 'ERROR: timeout غير متاح.'; exit 1; }
if command -v pnpm >/dev/null 2>&1; then PNPM=(pnpm); elif command -v corepack >/dev/null 2>&1; then PNPM=(corepack pnpm); else echo 'ERROR: pnpm/Corepack غير متاح.'; exit 1; fi
SPEC_HASH="$(sha256sum docs/SPEC.md | awk '{print $1}')"

git status --porcelain --untracked-files=all > "$STAGE/status.txt"
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  path="${line:3}"
  case "$path" in
    apply-4.24.4*.sh|apply-4_24_4*.sh) ;;
    *) [[ "$path" == "$SELF" ]] && continue
       echo "ERROR: توجد تغييرات خارج سكربتات 4.24.4: $path"; echo 'احفظ التغييرات أو أزلها قبل التشغيل.'; exit 1 ;;
  esac
done < "$STAGE/status.txt"

cat > "$STAGE/sales-history-screen.ts" <<'__SIS_42441_HELPER__'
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
__SIS_42441_HELPER__

cat > "$STAGE/sales-history-screen.test.ts" <<'__SIS_42441_HELPER_TEST__'
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { salesHistoryCanView, salesHistoryLoadErrorMessage } from "../src/sales-history-screen.ts";
import { salesHistoryWords } from "../src/sales-history.ts";

const permissions = (...codes: string[]) => ({ has: (code: string) => codes.includes(code) });
const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");
const codesOf = (file: string, type: string): string[] => {
  const m = read(file).match(new RegExp(`export type ${type} = ([^;]+);`));
  assert.ok(m, `${type} not found in ${file}`);
  return [...(m[1] as string).matchAll(/"([a-z_]+)"/g)].map((x) => x[1] as string);
};

test("sales history requires either seller-scoped view or all-sales view permission", () => {
  assert.equal(salesHistoryCanView(permissions("sales.view")), true);
  assert.equal(salesHistoryCanView(permissions("sales.view_all")), true);
  assert.equal(salesHistoryCanView(permissions("sales.view", "sales.view_all")), true);
  assert.equal(salesHistoryCanView(permissions("sales.create")), false);
  assert.equal(salesHistoryCanView(permissions("sales.return")), false);
  assert.equal(salesHistoryCanView(permissions("products.view")), false);
  assert.equal(salesHistoryCanView(permissions()), false);
});

test("the permission codes used by the gate really exist in the core permission list", () => {
  const source = read("packages/core/src/permissions.ts");
  for (const code of ["sales.view", "sales.view_all"]) assert.ok(source.includes(`"${code}"`), code);
});

test("every error code of the core sales-history and sale-detail reads has fixed words in both languages", () => {
  const codes = new Set([
    ...codesOf("packages/core/src/sales-history.ts", "SaleHistoryErrorCode"),
    ...codesOf("packages/core/src/sales-detail.ts", "SaleDetailErrorCode"),
  ]);
  assert.deepEqual([...codes].sort(), ["failed", "filter_invalid", "forbidden", "invalid_id", "not_found"]);
  for (const language of ["ar", "en"] as const) {
    const errors = salesHistoryWords(language).errors as Record<string, string>;
    for (const code of codes) {
      const message = salesHistoryLoadErrorMessage(code, language);
      assert.equal(message, errors[code], `${language}:${code}`);
      assert.notEqual(message.trim(), "");
    }
  }
});

test("unknown, missing and prototype-like codes fall back to the safe fixed message", () => {
  for (const language of ["ar", "en"] as const) {
    const failed = salesHistoryWords(language).errors.failed;
    for (const code of ["unexpected-private-error", "", "toString", "constructor", "__proto__", undefined]) {
      assert.equal(salesHistoryLoadErrorMessage(code, language), failed, `${language}:${String(code)}`);
    }
    assert.equal(salesHistoryLoadErrorMessage(42 as unknown as string, language), failed);
  }
});

test("the helper file is exported from @sis/ui and stays pure (relative imports only; no clock, random, network, storage or log)", () => {
  assert.match(read("packages/ui/src/index.ts"), /^export \* from "\.\/sales-history-screen\.ts";$/m);
  const source = read("packages/ui/src/sales-history-screen.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  for (const m of source.matchAll(/^\s*import\b[^;]*?from\s+"([^"]+)";/gm)) assert.match(m[1] as string, /^\.\/[a-z-]+\.ts$/, m[1]);
  assert.doesNotMatch(source, /\b(?:Date\.now|new Date|Math\.random|fetch|console|process|localStorage|sessionStorage|require)\b/);
});
__SIS_42441_HELPER_TEST__

git show HEAD:packages/ui/src/index.ts > "$STAGE/index.ts"
if grep -Fqx 'export * from "./sales-history-screen.ts";' "$STAGE/index.ts"; then
  echo 'ERROR: تصدير مساعدات 4.24.4.1 موجود مسبقاً؛ افحص حالة المستودع.'; exit 1
fi
printf 'export * from "./sales-history-screen.ts";\n' >> "$STAGE/index.ts"

git show HEAD:docs/ARCHITECTURE.md > "$STAGE/architecture.md"
cat >> "$STAGE/architecture.md" <<'__SIS_42441_ARCH__'

### 4.24.4.1 — sales-history UI access helpers (PURE UI SUPPORT)
- Adds `packages/ui/src/sales-history-screen.ts` with a UI-level permission gate for `sales.view` / `sales.view_all` and fixed bilingual error mapping. The core/storage layer remains authoritative for actual data access and row visibility.
- Adds focused unit tests for the permission gate and safe error fallback. Unknown error text is never shown to the user.
- This foundation part does not add a mobile screen, sales workspace, navigation entry, database/schema change, sale mutation, or change to `docs/SPEC.md`.
__SIS_42441_ARCH__

# Ensure the repository files have not changed since the guarded HEAD snapshots.
[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || { echo 'ERROR: بصمة docs/SPEC.md تغيرت.'; exit 1; }

mkdir -p packages/ui/src packages/ui/test
for path in packages/ui/src/sales-history-screen.ts packages/ui/test/sales-history-screen.test.ts; do
  [[ ! -e "$path" ]] || { echo "ERROR: الملف موجود مسبقاً: $path؛ لن نستبدله."; exit 1; }
done
if ! cmp -s <(git show HEAD:packages/ui/src/index.ts) packages/ui/src/index.ts; then echo 'ERROR: packages/ui/src/index.ts به تغييرات غير محفوظة.'; exit 1; fi
if ! cmp -s <(git show HEAD:docs/ARCHITECTURE.md) docs/ARCHITECTURE.md; then echo 'ERROR: docs/ARCHITECTURE.md به تغييرات غير محفوظة.'; exit 1; fi

install_file() {
  local src="$1" dest="$2"
  PENDING_TMP="$(mktemp "${dest}.sis-42441.XXXXXX")"
  cp "$src" "$PENDING_TMP"
  mv "$PENDING_TMP" "$dest"
  PENDING_TMP=""
}
INSTALLED=1
install_file "$STAGE/sales-history-screen.ts" packages/ui/src/sales-history-screen.ts
install_file "$STAGE/sales-history-screen.test.ts" packages/ui/test/sales-history-screen.test.ts
install_file "$STAGE/index.ts" packages/ui/src/index.ts
install_file "$STAGE/architecture.md" docs/ARCHITECTURE.md

[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || { echo 'ERROR: docs/SPEC.md تغيّر.'; exit 1; }
git diff --check
run node --experimental-strip-types --test packages/ui/test/sales-history-screen.test.ts
run "${PNPM[@]}" --filter @sis/ui test
run "${PNPM[@]}" --filter @sis/ui typecheck
run git diff --check
[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || { echo 'ERROR: docs/SPEC.md تغيّر أثناء الفحوصات.'; exit 1; }

git add "${TARGETS[@]}"
actual="$(git diff --cached --name-only | sort)"
expected="$(printf '%s\n' "${TARGETS[@]}" | sort)"
[[ "$actual" == "$expected" ]] || { echo 'ERROR: تغيّرت ملفات خارج نطاق 4.24.4.1:'; printf '%s\n' "$actual"; exit 1; }
git commit -m "feat(sales): add sales history UI permission helpers (4.24.4.1)"
echo 'تم حفظ 4.24.4.1. انتقل إلى 4.24.4.2 فقط بعد نجاح هذا السكربت.'
