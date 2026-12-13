// TEMPORARY (task 3.12): lets the owner try the table and the card list on a real device. Nothing is read or saved: the rows are fixed placeholder words and
// numbers made up for the try-out (they are not products and not real figures). Cases on purpose: a zero, a negative number, a missing value, a value
// hidden by permission, an invalid number, and two numbers inside text. It is removed with the temporary screen in task 3.14.
// A phone shows cards. A table needs a container at least 600 wide that also fits every column: try a tablet or a phone turned sideways.
import { useState } from "react";
import { View } from "react-native";
import { HIDDEN_CELL, layout, type CellValue, type ColumnDef } from "@sis/ui";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";

interface DemoRow {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly qty: CellValue;
  readonly price: CellValue;
  readonly note: string | null;
}

const BASE: readonly DemoRow[] = [
  { id: "1", name: "عنصر تجريبي 1", code: "TEST-001", qty: 12, price: 1250.5, note: "ملاحظة تجريبية" },
  { id: "2", name: "عنصر تجريبي 2", code: "TEST/002", qty: 0, price: 80, note: null },
  { id: "3", name: "عنصر تجريبي 3", code: null, qty: -3, price: HIDDEN_CELL, note: "كمية سالبة وسعر مخفي" },
  { id: "4", name: "عنصر تجريبي 10", code: "TEST-010", qty: 1200, price: 15, note: "الأرقام داخل النص تُرتَّب كأرقام" },
  { id: "5", name: "عنصر تجريبي 20", code: "TEST-020", qty: Number.NaN, price: 7.25, note: "كمية غير صالحة" },
];

const LONG: readonly DemoRow[] = Array.from({ length: 40 }, (_, i) => ({
  id: String(100 + i),
  name: `عنصر تجريبي ${i + 1}`,
  code: `TEST-${String(i + 1).padStart(3, "0")}`,
  qty: (i * 7) % 50,
  price: i * 12.25,
  note: i % 3 === 0 ? null : "ملاحظة تجريبية",
}));

const NAME: ColumnDef<DemoRow> = { id: "name", header: "الاسم", kind: "text", value: (r) => r.name, sortable: true, primary: true, weight: 2 };
const CODE: ColumnDef<DemoRow> = { id: "code", header: "الرمز", kind: "code", value: (r) => r.code, sortable: true };
const QTY: ColumnDef<DemoRow> = { id: "qty", header: "الكمية", kind: "number", value: (r) => r.qty, sortable: true };
const PRICE: ColumnDef<DemoRow> = { id: "price", header: "السعر", kind: "number", value: (r) => r.price, sortable: true, decimals: 2 };
const NOTE: ColumnDef<DemoRow> = { id: "note", header: "ملاحظة", kind: "text", value: (r) => r.note, weight: 2 };

const FEW: readonly ColumnDef<DemoRow>[] = [NAME, QTY, PRICE];
const MANY: readonly ColumnDef<DemoRow>[] = [
  NAME, CODE, QTY, PRICE, NOTE,
  ...[1, 2, 3, 4].map((n): ColumnDef<DemoRow> => ({ id: `extra${n}`, header: `حقل ${n}`, kind: "text", value: (r) => r.note })),
];

export function ListsPreview() {
  const [many, setMany] = useState(false);
  const [long, setLong] = useState(false);
  const [repeated, setRepeated] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);

  const first = BASE[0];
  const rows = repeated && first !== undefined ? [...(long ? LONG : BASE), first] : long ? LONG : BASE;

  return (
    <Card>
      <CardText role="label">تجربة الجداول والقوائم (مؤقتة)</CardText>
      <CardText role="bodySmall">للتجربة فقط. الأرقام والأسماء مختلقة للتجربة، ولا تقرأ ولا تغيّر أي بيانات. تُزال مع هذه الشاشة المؤقتة في المهمة 3.14.</CardText>
      <View style={{ gap: layout.itemGap }}>
        <Button label={many ? "الأعمدة: 9 (اضغط للتبديل)" : "الأعمدة: 3 (اضغط للتبديل)"} variant="secondary" onPress={() => setMany(!many)} fullWidth />
        <Button label={long ? "الصفوف: 40 (اضغط للتبديل)" : "الصفوف: 5 (اضغط للتبديل)"} variant="secondary" onPress={() => setLong(!long)} fullWidth />
        <Button label={repeated ? "معرّف مكرر: مفعّل (يجب ألا تُعرض القائمة)" : "معرّف مكرر: متوقف"} variant="secondary" onPress={() => setRepeated(!repeated)} fullWidth />
      </View>
      <DataList embedded columns={many ? MANY : FEW} rows={rows} keyOf={(r) => r.id} onPressRow={(r) => setPicked(r.name)} />
      {picked === null ? null : <CardText role="bodySmall">{`آخر صف ضغطت عليه: ${picked}`}</CardText>}
    </Card>
  );
}
