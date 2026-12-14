// Task 4.19.4ب. Immediate, read-only summary returned by the successful close transaction.
import { CASH_MOVEMENT_TYPES, type CloseShiftResult } from "@sis/core";
import { formatCashAmount, formatCloseDifference, movementTimeText, shiftCloseSummaryWords, type StatusKind } from "@sis/ui";
import { Card, CardText } from "./components/Card";
import { useLanguage } from "./language";

export interface ClosedShiftSummary {
  readonly result: CloseShiftResult;
  readonly registerName: string;
  readonly openedAt: number;
}

const STATUS: Readonly<Record<CloseShiftResult["kind"], StatusKind>> = {
  balanced: "success", surplus: "warning", shortage: "danger",
};
const LTR = "\u200E";

/** Displays the figures returned by the close transaction; it never calculates or saves them. */
export function ShiftCloseSummary({ summary }: { readonly summary: ClosedShiftSummary }) {
  const words = shiftCloseSummaryWords(useLanguage().language);
  const { result } = summary;
  return (
    <Card status={STATUS[result.kind]}>
      <CardText role="label">{words.title}</CardText>
      <CardText role="body">{words.success}</CardText>
      <CardText role="bodySmall">{`${words.register}: ${summary.registerName}`}</CardText>
      <CardText role="bodySmall">{`${words.openedAt}: ${movementTimeText(summary.openedAt)}`}</CardText>
      <CardText role="bodySmall">{`${words.closedAt}: ${movementTimeText(result.closedAt)}`}</CardText>
      <CardText role="bodySmall">{`${words.opening}: ${LTR}${formatCashAmount(result.opening)}`}</CardText>
      <CardText role="bodySmall">{`${words.expected}: ${LTR}${formatCashAmount(result.expected)}`}</CardText>
      <CardText role="bodySmall">{`${words.counted}: ${LTR}${formatCashAmount(result.counted)}`}</CardText>
      <CardText role="label">{`${words.difference}: ${LTR}${formatCloseDifference(result.difference)}`}</CardText>
      <CardText role="bodySmall">{`${words.differenceKind}: ${words.kinds[result.kind]}`}</CardText>
      <CardText role="bodySmall">{`${words.movementCount}: ${result.movementCount}`}</CardText>
      <CardText role="label">{words.movementsTitle}</CardText>
      {CASH_MOVEMENT_TYPES.map((type) => (
        <CardText key={type} role="bodySmall">{`${words.types[type]}: ${LTR}${formatCashAmount(result.totals[type])}`}</CardText>
      ))}
    </Card>
  );
}
