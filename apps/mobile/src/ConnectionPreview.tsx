// TEMPORARY (task 3.11): lets the owner try every offline, sync and permission-denied state on a real device. Every state except the first is
// SIMULATED: nothing is connected, nothing is read or saved, and there is no server yet (it comes in stage 13). The first state shown is the
// real one today: sync is not set up. It is removed with the temporary screen in task 3.14.
import { useState } from "react";
import { View } from "react-native";
import { NO_SYNC, layout, type Connectivity, type ConnectionInput, type SyncSnapshot } from "@sis/ui";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { AccessDeniedState, ConnectionStatus, HiddenValue, OfflineBlockedState } from "./components/ConnectionViews";

const MINUTE_MS = 60_000;

type Demo =
  | { readonly kind: "connection"; readonly input: ConnectionInput }
  | { readonly kind: "offlineBlocked" }
  | { readonly kind: "deniedScreen" }
  | { readonly kind: "deniedAction" }
  | { readonly kind: "hidden" };

/** What is true today: no sync is set up and no source tells whether the device is online. */
function initial(): Demo {
  return { kind: "connection", input: { connectivity: "unknown", sync: NO_SYNC, now: Date.now() } };
}

/** A simulated sync that was set up and worked 5 minutes ago, changed by `over`. */
function simulated(connectivity: Connectivity, over: Partial<SyncSnapshot>): Demo {
  const now = Date.now();
  return { kind: "connection", input: { connectivity, now, sync: { phase: "idle", pendingCount: 0, conflictCount: 0, lastSyncedAt: now - 5 * MINUTE_MS, ...over } } };
}

export function ConnectionPreview() {
  const [demo, setDemo] = useState<Demo>(initial);

  return (
    <Card>
      <CardText role="label">تجربة حالات الاتصال والمزامنة والصلاحيات (مؤقتة)</CardText>
      <CardText role="bodySmall">للتجربة فقط. الحالة الأولى هي الحقيقية الآن (المزامنة غير مفعّلة). كل ما عداها محاكاة: لا اتصال ولا خادم ولا بيانات تُقرأ أو تُحفظ. تُزال مع هذه الشاشة المؤقتة في المهمة 3.14.</CardText>
      <View style={{ gap: layout.itemGap }}>
        <Button label="الحالة الحقيقية الآن" variant="secondary" onPress={() => setDemo(initial())} fullWidth />
        <Button label="دون اتصال (محاكاة)" variant="secondary" onPress={() => setDemo(simulated("offline", {}))} fullWidth />
        <Button label="دون اتصال مع 7 تغييرات تنتظر (محاكاة)" variant="secondary" onPress={() => setDemo(simulated("offline", { pendingCount: 7 }))} fullWidth />
        <Button label="جارٍ المزامنة (محاكاة)" variant="secondary" onPress={() => setDemo(simulated("online", { phase: "syncing", pendingCount: 3 }))} fullWidth />
        <Button label="مزامنة ناجحة (محاكاة)" variant="secondary" onPress={() => setDemo(simulated("online", {}))} fullWidth />
        <Button label="فشل المزامنة (محاكاة)" variant="secondary" onPress={() => setDemo(simulated("online", { phase: "failed", pendingCount: 3 }))} fullWidth />
        <Button label="تعارض في المزامنة (محاكاة)" variant="secondary" onPress={() => setDemo(simulated("online", { conflictCount: 2 }))} fullWidth />
        <Button label="ميزة تحتاج اتصالاً (محاكاة)" variant="secondary" onPress={() => setDemo({ kind: "offlineBlocked" })} fullWidth />
        <Button label="شاشة بلا صلاحية (محاكاة)" variant="secondary" onPress={() => setDemo({ kind: "deniedScreen" })} fullWidth />
        <Button label="عملية بلا صلاحية (محاكاة)" variant="secondary" onPress={() => setDemo({ kind: "deniedAction" })} fullWidth />
        <Button label="قيمة مخفية بالصلاحية (محاكاة)" variant="secondary" onPress={() => setDemo({ kind: "hidden" })} fullWidth />
      </View>
      {demo.kind === "connection" ? (
        <ConnectionStatus
          input={demo.input}
          onRetry={() => setDemo(simulated("online", { phase: "syncing", pendingCount: 3 }))}
          onReview={() => setDemo(simulated("online", {}))}
        />
      ) : demo.kind === "offlineBlocked" ? (
        <OfflineBlockedState words={{ feature: "ميزة تجريبية" }} onRetry={() => setDemo(initial())} />
      ) : demo.kind === "deniedScreen" ? (
        <AccessDeniedState kind="screen" words={{ permissionLabel: "عرض المنتجات" }} onBack={() => setDemo(initial())} />
      ) : demo.kind === "deniedAction" ? (
        <AccessDeniedState kind="action" words={{ permissionLabel: "تسوية المخزون" }} />
      ) : (
        <Card variant="muted">
          <CardText role="label">سعر الشراء</CardText>
          <HiddenValue />
        </Card>
      )}
    </Card>
  );
}
