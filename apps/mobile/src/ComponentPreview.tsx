// Preview of the 3.4 buttons and cards in the current mode, for checking them on a device (3.6, 3.7). It does nothing and is
// labelled as a preview; it is removed when the real login screen arrives (3.5). The text on every status card says its kind in words.
import { View } from "react-native";
import { layout } from "@sis/ui";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";

const noop = (): void => undefined;

export function ComponentPreview() {
  return (
    <Card>
      <CardText role="label">معاينة الأزرار والبطاقات (للتصميم فقط، لا تنفّذ شيئاً)</CardText>
      <View style={{ gap: layout.itemGap }}>
        <Button label="حفظ" onPress={noop} fullWidth />
        <Button label="إلغاء" onPress={noop} variant="secondary" fullWidth />
        <Button label="حذف" onPress={noop} variant="danger" fullWidth />
        <Button label="المزيد" onPress={noop} variant="ghost" fullWidth />
        <Button label="غير متاح" onPress={noop} disabled fullWidth />
        <Button label="جارٍ الحفظ" onPress={noop} loading fullWidth />
        <Button label="زر كبير" onPress={noop} size="large" fullWidth />
      </View>
      <Card status="info" elevation="none"><CardText role="bodySmall">معلومة: هذه بطاقة معلومات.</CardText></Card>
      <Card status="success" elevation="none"><CardText role="bodySmall">نجاح: تمت العملية.</CardText></Card>
      <Card status="warning" elevation="none"><CardText role="bodySmall">تنبيه: يحتاج انتباهاً.</CardText></Card>
      <Card status="danger" elevation="none"><CardText role="bodySmall">خطأ: فشلت العملية.</CardText></Card>
      <Card variant="muted" elevation="none" onPress={noop} accessibilityLabel="بطاقة قابلة للضغط"><CardText>بطاقة قابلة للضغط</CardText></Card>
    </Card>
  );
}
