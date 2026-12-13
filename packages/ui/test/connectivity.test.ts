import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACCESS_TEXT, CONNECTIVITIES, NO_SYNC, STATUS_WORDS, SYNC_PHASES, arabicCount, connectionStatus, deniedContent, hiddenValue, offlineBlockedContent,
  safePermissionLabel, timeAgoText,
  type Connectivity, type SyncSnapshot,
} from "../src/index.ts";
// Read-only look at the permission catalog (the words the owner sees). @sis/ui does not depend on @sis/core: only this test reads it.
import { PERMISSIONS } from "../../core/src/permissions.ts";

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const synced = (over: Partial<SyncSnapshot> = {}): SyncSnapshot => ({ phase: "idle", pendingCount: 0, conflictCount: 0, lastSyncedAt: NOW - 5 * MIN, ...over });
const show = (connectivity: Connectivity, sync: SyncSnapshot, now = NOW) => connectionStatus({ connectivity, sync, now });

// ---------------------------------------------------------------- Arabic counts and time

test("Arabic counts: 1 and 2 are words, 3-10 plural, 11+ singular, by the last two digits", () => {
  const f = { one: "تغيير واحد", two: "تغييران", few: "تغييرات", many: "تغييراً" };
  assert.equal(arabicCount(1, f), "تغيير واحد");
  assert.equal(arabicCount(2, f), "تغييران");
  assert.equal(arabicCount(3, f), "3 تغييرات");
  assert.equal(arabicCount(10, f), "10 تغييرات");
  assert.equal(arabicCount(11, f), "11 تغييراً");
  assert.equal(arabicCount(99, f), "99 تغييراً");
  assert.equal(arabicCount(103, f), "103 تغييرات");
  assert.equal(arabicCount(111, f), "111 تغييراً");
  for (const bad of [0.5, -1, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(arabicCount(bad, f), "", String(bad));
});

test("time ago in Arabic", () => {
  assert.equal(timeAgoText(NOW - 10_000, NOW), "قبل لحظات");
  assert.equal(timeAgoText(NOW - MIN, NOW), "قبل دقيقة");
  assert.equal(timeAgoText(NOW - 2 * MIN, NOW), "قبل دقيقتين");
  assert.equal(timeAgoText(NOW - 5 * MIN, NOW), "قبل 5 دقائق");
  assert.equal(timeAgoText(NOW - 15 * MIN, NOW), "قبل 15 دقيقة");
  assert.equal(timeAgoText(NOW - HOUR, NOW), "قبل ساعة");
  assert.equal(timeAgoText(NOW - 3 * HOUR, NOW), "قبل 3 ساعات");
  assert.equal(timeAgoText(NOW - DAY, NOW), "قبل يوم");
  assert.equal(timeAgoText(NOW - 2 * DAY, NOW), "قبل يومين");
  assert.equal(timeAgoText(NOW - 12 * DAY, NOW), "قبل 12 يوماً");
});

test("a missing, bad or future time is unknown, never 'just now'", () => {
  assert.equal(timeAgoText(null, NOW), null);
  assert.equal(timeAgoText(Number.NaN, NOW), null);
  assert.equal(timeAgoText(NOW, Number.NaN), null);
  assert.equal(timeAgoText(NOW + 2 * MIN, NOW), null);
  assert.equal(timeAgoText(NOW + 30_000, NOW), "قبل لحظات"); // a small clock difference is tolerated
});

// ---------------------------------------------------------------- the connection and the sync

test("until the server exists: sync is not set up, said plainly, quietly, whatever the connection", () => {
  for (const c of CONNECTIVITIES) {
    const v = show(c, NO_SYNC);
    assert.equal(v.presentation, "quiet", c);
    assert.equal(v.status, "info", c);
    assert.match(v.heading, /^معلومة: المزامنة غير مفعّلة/, c);
    assert.match(v.message, /هذا الجهاز فقط/, c);
    assert.equal(v.action, null, c);
  }
  // counts that cannot exist yet are ignored
  assert.equal(show("offline", { ...NO_SYNC, pendingCount: 5, conflictCount: 2 }).heading, show("online", NO_SYNC).heading);
});

test("offline with a sync set up is information, never an error, and says the work continues and is kept", () => {
  const v = show("offline", synced());
  assert.equal(v.presentation, "banner");
  assert.equal(v.status, "info");
  assert.match(v.heading, /^معلومة: /);
  assert.match(v.message, /متابعة العمل/);
  assert.match(v.message, /هذا الجهاز/);
  assert.equal(v.action, null);
  assert.equal(v.live, "polite");
});

test("offline with changes waiting counts them in Arabic", () => {
  assert.match(show("offline", synced({ pendingCount: 1 })).message, /تغيير واحد/);
  assert.match(show("offline", synced({ pendingCount: 2 })).message, /تغييران/);
  assert.match(show("offline", synced({ pendingCount: 7 })).message, /7 تغييرات/);
  assert.match(show("offline", synced({ pendingCount: 12 })).message, /12 تغييراً/);
});

test("a conflict outranks everything, keeps both versions, and offers the review", () => {
  for (const c of CONNECTIVITIES) {
    for (const phase of ["idle", "syncing", "failed"] as const) {
      const v = show(c, synced({ phase, conflictCount: 2 }));
      assert.equal(v.presentation, "banner", `${c}/${phase}`);
      assert.equal(v.status, "warning");
      assert.match(v.heading, /^تنبيه: يوجد تعارضان/);
      assert.match(v.message, /لن يُستبدل أي إصدار قبل أن تقرّر أنت/);
      assert.equal(v.action, "review");
      assert.equal(v.actionLabel, "مراجعة التعارضات");
    }
  }
  assert.match(show("online", synced({ conflictCount: 1 })).heading, /تعارض واحد/);
  assert.match(show("online", synced({ conflictCount: 4 })).heading, /4 تعارضات/);
});

test("a failed sync says the data is safe on the device, how much waits, and offers a retry", () => {
  const v = show("online", synced({ phase: "failed", pendingCount: 3 }));
  assert.equal(v.presentation, "banner");
  assert.equal(v.status, "warning");
  assert.match(v.heading, /^تنبيه: تعذّرت المزامنة/);
  assert.match(v.message, /لم تُفقد/);
  assert.match(v.message, /3 تغييرات/);
  assert.equal(v.action, "retry");
  assert.equal(v.actionLabel, "إعادة المحاولة");
  assert.equal(v.live, "assertive");
  assert.doesNotMatch(show("online", synced({ phase: "failed" })).message, /ينتظر|تنتظر/);
});

test("quiet lines: syncing, waiting, never synced", () => {
  assert.match(show("online", synced({ phase: "syncing" })).heading, /جارٍ المزامنة/);
  assert.equal(show("online", synced({ phase: "syncing" })).presentation, "quiet");
  assert.match(show("online", synced({ pendingCount: 4 })).heading, /تغييرات تنتظر الإرسال/);
  const never = show("online", synced({ lastSyncedAt: null }));
  assert.match(never.heading, /لم تتم أي مزامنة بعد/);
  assert.equal(never.status, "info");
});

test("a success is shown only for a real, valid last success with nothing waiting and no conflict", () => {
  const ok = show("online", synced());
  assert.equal(ok.status, "success");
  assert.match(ok.heading, /^تم: المزامنة محدّثة/);
  assert.match(ok.message, /قبل 5 دقائق/);
  assert.equal(ok.presentation, "quiet");
  // "unknown" connection does not stop a success that was real
  assert.equal(show("unknown", synced()).status, "success");
});

test("a success is never claimed from a missing, bad or future time, or from a bad count", () => {
  assert.notEqual(show("online", synced({ lastSyncedAt: null })).status, "success");
  assert.notEqual(show("online", synced({ lastSyncedAt: Number.NaN })).status, "success");
  const future = show("online", synced({ lastSyncedAt: NOW + HOUR }));
  assert.notEqual(future.status, "success");
  assert.match(future.heading, /وقت آخر مزامنة غير معروف/);
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.notEqual(show("online", synced({ pendingCount: bad })).status, "success", String(bad));
    assert.notEqual(show("online", synced({ conflictCount: bad })).status, "success", String(bad));
    assert.match(show("online", synced({ pendingCount: bad })).heading, /غير معروفة/);
  }
});

test("exhaustive: every answer starts with its status word, success has its conditions, banners are the ones that need attention", () => {
  const pendings = [0, 1, 5, Number.NaN];
  const conflicts = [0, 3, -1];
  const times = [null, NOW - 5 * MIN, NOW + DAY];
  for (const connectivity of CONNECTIVITIES) {
    for (const phase of SYNC_PHASES) {
      for (const pendingCount of pendings) {
        for (const conflictCount of conflicts) {
          for (const lastSyncedAt of times) {
            const sync: SyncSnapshot = { phase, pendingCount, conflictCount, lastSyncedAt };
            const v = show(connectivity, sync);
            const label = JSON.stringify({ connectivity, sync });
            assert.ok(v.heading.startsWith(`${STATUS_WORDS[v.status]}: `), label);
            assert.ok(v.message.length > 0, label);
            assert.equal(v.action === null, v.actionLabel === null, label);
            if (v.status === "success") {
              assert.equal(phase, "idle", label);
              assert.equal(pendingCount, 0, label);
              assert.equal(conflictCount, 0, label);
              assert.equal(lastSyncedAt, NOW - 5 * MIN, label);
              assert.notEqual(connectivity, "offline", label);
            }
            if (v.presentation === "banner") assert.ok(phase !== "notConfigured", label);
            // never claims it is offline or online when no source says so
            if (connectivity !== "offline") assert.doesNotMatch(v.heading, /دون اتصال/, label);
            // text never carries a raw number glitch
            assert.doesNotMatch(`${v.heading} ${v.message}`, /NaN|undefined|null|Infinity/, label);
          }
        }
      }
    }
  }
});

// ---------------------------------------------------------------- a feature that needs a connection

test("a feature that needs the internet says so, says nothing changed, and keeps the rest of the app usable", () => {
  const v = offlineBlockedContent({ feature: "إرسال واتساب" });
  assert.match(v.heading, /^تنبيه: لا يوجد اتصال/);
  assert.match(v.message, /^إرسال واتساب تحتاج اتصالاً بالإنترنت/);
  assert.match(v.message, /لم يتغيّر أي شيء في بياناتك/);
  assert.match(v.message, /بقية التطبيق يعمل/);
  assert.match(offlineBlockedContent().message, /^هذه الميزة تحتاج/);
  assert.equal(offlineBlockedContent().retryLabel, "إعادة المحاولة");
  assert.equal(offlineBlockedContent({ message: "  تُحفظ الرسالة وتُرسل لاحقاً.  " }).message, "تُحفظ الرسالة وتُرسل لاحقاً.");
  assert.match(offlineBlockedContent({ feature: "   ", message: "   " }).message, /^هذه الميزة تحتاج/);
});

// ---------------------------------------------------------------- permission denied

test("a refused screen says nothing changed, offers a way back, and has no retry", () => {
  const d = deniedContent("screen");
  assert.match(d.heading, /^تنبيه: لا تملك صلاحية$/);
  assert.match(d.message, /^لم يتغيّر أي شيء\./);
  assert.match(d.message, /مالك الصيدلية أو المدير/);
  assert.equal(d.backLabel, "رجوع");
  assert.doesNotMatch(d.message, /إعادة المحاولة/);
});

test("a refused action says nothing was done and that the data did not change, and stays where it is", () => {
  const d = deniedContent("action");
  assert.match(d.message, /^لم يُنفَّذ أي شيء ولم تتغيّر بياناتك\./);
  assert.equal(d.backLabel, null);
});

test("the permission is named in words from the catalog, never by its code", () => {
  const products = PERMISSIONS.find((p) => p.code === "products.view");
  assert.ok(products);
  assert.match(deniedContent("screen", { permissionLabel: products.description }).message, /صلاحية «عرض المنتجات»/);
  assert.match(deniedContent("action", { permissionLabel: "إضافة مستخدم" }).message, /تحتاج هذه العملية صلاحية «إضافة مستخدم»/);
  for (const code of ["products.view", "sales.void", "users_create", "x-y:z", "  audit.view  "]) {
    assert.equal(safePermissionLabel(code), undefined, code);
    assert.doesNotMatch(deniedContent("screen", { permissionLabel: code }).message, /[A-Za-z]/, code);
  }
  assert.equal(safePermissionLabel("   "), undefined);
  assert.equal(safePermissionLabel(undefined), undefined);
  assert.equal(safePermissionLabel(" عرض المنتجات "), "عرض المنتجات");
});

test("every permission description of the catalog is accepted as words (none looks like a code)", () => {
  for (const p of PERMISSIONS) assert.equal(safePermissionLabel(p.description), p.description, p.code);
});

test("a value hidden by permission is a dash with a spoken label, never 0 and never empty", () => {
  const h = hiddenValue();
  assert.equal(h.text, ACCESS_TEXT.hiddenValue);
  assert.ok(h.text.trim().length > 0);
  assert.doesNotMatch(h.text, /[0-9٠-٩]/);
  assert.match(h.accessibilityLabel, /مخفي حسب صلاحيتك/);
});
