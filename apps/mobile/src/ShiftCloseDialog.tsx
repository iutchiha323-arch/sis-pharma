// Task 4.19.4أ.2. The shift-close dialog, DISPLAY ONLY: the counted amount, the expected cash and the difference while the person types.
// All figures and words come from @sis/ui (4.19.4أ.1). No storage and no confirm button here (4.19.4أ.3 and 4.19.4أ.4).
import { useState } from "react";
import { formatCashAmount, formatCloseDifference, shiftCloseDialogState, shiftCloseDialogWords, type CloseDifferenceKind, type StatusKind } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { CardText } from "./components/Card";
import { Dialog } from "./components/Dialog";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";

export interface ShiftCloseDialogProps {
  readonly visible: boolean;
  /** Opening + movements of the shift, worked out by the core. */
  readonly expected: number;
  readonly onCancel: () => void;
}

const STATUS: Readonly<Record<CloseDifferenceKind, StatusKind>> = { balanced: "success", surplus: "warning", shortage: "danger" };
// Keeps a minus or plus sign on the correct side of the number inside an Arabic line.
const LTR = "\u200E";

/** Mounted only while open, so every opening starts with an empty box. */
export function ShiftCloseDialog(props: ShiftCloseDialogProps) {
  return props.visible ? <OpenDialog {...props} /> : null;
}

function OpenDialog({ expected, onCancel }: ShiftCloseDialogProps) {
  const words = shiftCloseDialogWords(useLanguage().language);
  const [counted, setCounted] = useState("");
  const state = shiftCloseDialogState(expected, counted);

  return (
    <Dialog visible kind="info" title={words.title} message={words.note} closeLabel={words.close} onCancel={onCancel}>
      {state.status === "unavailable" ? (
        <NoticeCard notice={{ status: "danger", text: words.unavailable }} />
      ) : (
        <>
          <CardText role="label">{`${words.expected}: ${LTR}${formatCashAmount(state.expected)}`}</CardText>
          {/* kind "text" on purpose: a number field would drop "." and "-" silently and turn 1.5 into 15 */}
          <TextField label={words.counted} value={counted} onChangeText={setCounted} keyboardType="number-pad" contentLanguage="en"
            hint={words.countedHint} error={state.status === "invalid" ? words.countedErrors[state.error] : undefined} maxLength={30} />
          <CardText role="label">{`${words.difference}: ${state.status === "ready" ? `${LTR}${formatCloseDifference(state.difference)}` : "—"}`}</CardText>
          {state.status === "ready" ? <NoticeCard notice={{ status: STATUS[state.kind], text: `${words.kinds[state.kind]}: ${words.kindHints[state.kind]}` }} /> : null}
        </>
      )}
    </Dialog>
  );
}
