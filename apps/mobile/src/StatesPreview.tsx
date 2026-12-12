// TEMPORARY (task 3.10): lets the owner try every loading, empty, error and success state on a real device. It changes nothing in the data:
// the list is made of fixed placeholder words and nothing is read or saved. It is removed with the temporary screen in task 3.14.
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { layout, type ScreenStatus } from "@sis/ui";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { ErrorState, StateGate, SuccessState } from "./components/StateViews";

const LOAD_MS = 3000;
const PLACEHOLDERS = ["عنصر تجريبي ١", "عنصر تجريبي ٢", "عنصر تجريبي ٣"] as const;

interface Demo { readonly status: ScreenStatus; readonly itemCount: number | null; readonly filtered: boolean }

export function StatesPreview() {
  const [demo, setDemo] = useState<Demo>({ status: "loaded", itemCount: PLACEHOLDERS.length, filtered: false });
  const [variant, setVariant] = useState<"spinner" | "skeleton">("spinner");
  const [showSuccess, setShowSuccess] = useState(false);
  const [writeFailed, setWriteFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);

  function stopTimer(): void {
    if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; }
  }
  /** Shows `now`, and after the wait shows `later` (a fake load: nothing is read). */
  function show(now: Demo, later?: Demo): void {
    stopTimer();
    setShowSuccess(false);
    setWriteFailed(false);
    setDemo(now);
    if (later !== undefined) timer.current = setTimeout(() => setDemo(later), LOAD_MS);
  }

  const full: Demo = { status: "loaded", itemCount: PLACEHOLDERS.length, filtered: false };

  return (
    <Card>
      <CardText role="label">تجربة حالات التحميل والفراغ والخطأ والنجاح (مؤقتة)</CardText>
      <CardText role="bodySmall">للتجربة فقط. لا تقرأ ولا تغيّر أي بيانات، وتُزال مع هذه الشاشة المؤقتة في المهمة 3.14.</CardText>
      <View style={{ gap: layout.itemGap }}>
        <Button label={`شكل التحميل: ${variant === "spinner" ? "دائرة (اضغط للتبديل)" : "هيكل (اضغط للتبديل)"}`} variant="ghost" onPress={() => setVariant(variant === "spinner" ? "skeleton" : "spinner")} fullWidth />
        <Button label="تحميل أول مرة (3 ثوانٍ)" variant="secondary" onPress={() => show({ status: "loading", itemCount: null, filtered: false }, full)} fullWidth />
        <Button label="تحديث مع بقاء البيانات (3 ثوانٍ)" variant="secondary" onPress={() => show({ status: "loading", itemCount: PLACEHOLDERS.length, filtered: false }, full)} fullWidth />
        <Button label="قائمة فارغة" variant="secondary" onPress={() => show({ status: "loaded", itemCount: 0, filtered: false })} fullWidth />
        <Button label="بحث بلا نتائج" variant="secondary" onPress={() => show({ status: "loaded", itemCount: 0, filtered: true })} fullWidth />
        <Button label="فشل التحميل" variant="secondary" onPress={() => show({ status: "failed", itemCount: null, filtered: false })} fullWidth />
        <Button label="فشل التحديث مع بقاء البيانات" variant="secondary" onPress={() => show({ status: "failed", itemCount: PLACEHOLDERS.length, filtered: false })} fullWidth />
        <Button label="فشل حفظ (يقول ما حدث للبيانات)" variant="secondary" onPress={() => { stopTimer(); setShowSuccess(false); setWriteFailed(true); }} fullWidth />
        <Button label="نجاح ينهي مهمة" variant="secondary" onPress={() => { stopTimer(); setWriteFailed(false); setShowSuccess(true); }} fullWidth />
      </View>
      {showSuccess ? (
        <SuccessState words={{ title: "تم الحفظ (تجريبي)", message: "لم يُحفظ شيء فعلاً: هذه تجربة.", nextLabel: "عودة إلى القائمة" }} onNext={() => show(full)} />
      ) : writeFailed ? (
        <ErrorState
          kind="write"
          words={{ title: "تعذّر الحفظ (تجريبي)", message: "لم يُحفظ شيء ولم يتغيّر أي مخزون. هذه تجربة." }}
          onRetry={() => show(full)}
        />
      ) : (
        <StateGate
          status={demo.status}
          itemCount={demo.itemCount}
          filtered={demo.filtered}
          loadingVariant={variant}
          emptyWords={{ title: "لا توجد عناصر", message: "هذه قائمة تجريبية فارغة.", actionLabel: "إضافة عنصر (تجريبي)" }}
          onEmptyAction={() => show(full)}
          onClearFilter={() => show(full)}
          onRetry={() => show({ status: "loading", itemCount: demo.itemCount, filtered: false }, full)}
        >
          <View style={{ gap: layout.itemGap }}>
            {PLACEHOLDERS.slice(0, demo.itemCount ?? 0).map((name) => <Card key={name} variant="muted"><CardText>{name}</CardText></Card>)}
          </View>
        </StateGate>
      )}
    </Card>
  );
}
