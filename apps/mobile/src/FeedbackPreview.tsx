// TEMPORARY (task 3.9): lets the owner try every kind of dialog and notification on a real device. It changes nothing in the data:
// the "danger" dialog only says that nothing was deleted. It is removed with the temporary screen in task 3.14.
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { layout } from "@sis/ui";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { Dialog } from "./components/Dialog";
import { useNotify } from "./components/Notifications";

type Open = null | "info" | "confirm" | "danger";
const WORK_MS = 1500;

export function FeedbackPreview() {
  const { notify } = useNotify();
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);

  function runFakeWork(): void {
    setBusy(true);
    timer.current = setTimeout(() => {
      setBusy(false);
      setOpen(null);
      notify({ status: "success", text: "اكتمل الإجراء التجريبي." });
    }, WORK_MS);
  }

  return (
    <Card>
      <CardText role="label">تجربة الحوارات والإشعارات (مؤقتة)</CardText>
      <CardText role="bodySmall">للتجربة فقط. لا تغيّر أي بيانات، وتُزال مع هذه الشاشة المؤقتة في المهمة 3.14.</CardText>
      <View style={{ gap: layout.itemGap }}>
        <Button label="إشعار نجاح" variant="secondary" onPress={() => notify({ status: "success", text: "تم الحفظ." })} fullWidth />
        <Button label="إشعار معلومة (اضغط مرتين: لا يتكرر)" variant="secondary" onPress={() => notify({ status: "info", text: "هذه معلومة للتجربة." })} fullWidth />
        <Button label="إشعار تنبيه" variant="secondary" onPress={() => notify({ status: "warning", text: "المخزون أقل من الحد الأدنى." })} fullWidth />
        <Button label="إشعار خطأ (يبقى حتى تغلقه)" variant="secondary" onPress={() => notify({ status: "danger", text: "تعذّر الحفظ. لم يُغيَّر شيء." })} fullWidth />
        <Button
          label="إشعار مع زر"
          variant="secondary"
          onPress={() => notify({ status: "info", text: "تم نقل العنصر إلى الأرشيف.", actionLabel: "تراجع", onAction: () => notify({ status: "success", text: "تم التراجع (تجريبي)." }) })}
          fullWidth
        />
        <Button label="حوار معلومات" variant="secondary" onPress={() => setOpen("info")} fullWidth />
        <Button label="حوار تأكيد (مع عمل جارٍ)" variant="secondary" onPress={() => setOpen("confirm")} fullWidth />
        <Button label="حوار خطير" variant="secondary" onPress={() => setOpen("danger")} fullWidth />
      </View>
      <Dialog
        visible={open === "info"} kind="info" title="مثال لحوار معلومات" message="هذا حوار للقراءة فقط. يُغلق بزر الإغلاق أو بزر الرجوع أو بلمس المنطقة المعتمة."
        onCancel={() => setOpen(null)}
      />
      <Dialog
        visible={open === "confirm"} kind="confirm" title="تأكيد الإجراء التجريبي" message="سيعمل إجراء وهمي لثانية ونصف. أثناءه لا يُغلق الحوار ولا يمكن الضغط على أي زر مرتين."
        confirmLabel="ابدأ الإجراء" busy={busy} onConfirm={runFakeWork} onCancel={() => setOpen(null)}
      />
      <Dialog
        visible={open === "danger"} kind="danger" status="warning" title="حذف تجريبي"
        message="هذا مثال لحوار خطير: زر الإلغاء أولاً، ولمس المنطقة المعتمة لا يغلقه. لن يُحذف أي شيء فعلاً."
        confirmLabel="حذف (تجريبي)" onConfirm={() => { setOpen(null); notify({ status: "info", text: "لم يُحذف شيء: هذا اختبار." }); }} onCancel={() => setOpen(null)}
      />
    </Card>
  );
}
