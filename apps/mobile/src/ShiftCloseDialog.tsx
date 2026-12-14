// The shift-close dialog (4.19.4أ.2 display, 4.19.4أ.3 confirm button and repeated-close guard).
// All figures and words come from @sis/ui. No storage here: `onConfirm` does the close (4.19.4أ.4).
import { useState } from "react";
import { createSubmitGuard, formatCashAmount, formatCloseDifference, shiftCloseDialogState, shiftCloseDialogWords, type CloseDifferenceKind, type StatusKind, type SubmitPhase } from "@sis/ui";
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
  /** Fixed words of `shiftCloseErrorMessage`; never an exception text. */
  readonly closeError?: string | null;
  readonly onClearError: () => void;
  /** Closes the shift with the counted amount. Returns true only when it was closed. */
  readonly onConfirm: (counted: number) => Promise<boolean>;
}

const STATUS: Readonly<Record<CloseDifferenceKind, StatusKind>> = { balanced: "success", surplus: "warning", shortage: "danger" };
// Keeps a minus or plus sign on the correct side of the number inside an Arabic line.
const LTR = "\u200E";

/** Mounted only while open, so every opening starts with an empty box and a fresh guard. */
export function ShiftCloseDialog(props: ShiftCloseDialogProps) {
  return props.visible ? <OpenDialog {...props} /> : null;
}

function OpenDialog({ expected, onCancel, onConfirm, closeError, onClearError }: ShiftCloseDialogProps) {
  const words = shiftCloseDialogWords(useLanguage().language);
  const [counted, setCounted] = useState("");
  const [phase, setPhase] = useState<SubmitPhase>("idle");
  const [guard] = useState(() => createSubmitGuard(setPhase));
  const state = shiftCloseDialogState(expected, counted);

  const confirm = () => {
    if (state.status !== "ready") return;
    const amount = state.counted;
    void guard.submit(() => onConfirm(amount));
  };

  return (
    <Dialog visible kind="confirm" title={words.title} message={words.note} cancelLabel={words.cancel} onCancel={onCancel}
      confirmLabel={phase === "busy" ? words.closing : words.confirm} onConfirm={confirm}
      busy={phase === "busy"} confirmDisabled={state.status !== "ready" || phase === "done"}>
      {state.status === "unavailable" ? (
        <NoticeCard notice={{ status: "danger", text: words.unavailable }} />
      ) : (
        <>
          <CardText role="label">{`${words.expected}: ${LTR}${formatCashAmount(state.expected)}`}</CardText>
          {/* kind "text" on purpose: a number field would drop "." and "-" silently and turn 1.5 into 15 */}
          <TextField label={words.counted} value={counted} onChangeText={(value) => { setCounted(value); onClearError(); }} keyboardType="number-pad" contentLanguage="en" disabled={phase !== "idle"}
            hint={words.countedHint} error={state.status === "invalid" ? words.countedErrors[state.error] : undefined} maxLength={30} />
          <CardText role="label">{`${words.difference}: ${state.status === "ready" ? `${LTR}${formatCloseDifference(state.difference)}` : "—"}`}</CardText>
          {state.status === "ready" ? <NoticeCard notice={{ status: STATUS[state.kind], text: `${words.kinds[state.kind]}: ${words.kindHints[state.kind]}` }} /> : null}
          {closeError !== undefined && closeError !== null ? <NoticeCard notice={{ status: "danger", text: closeError }} /> : null}
        </>
      )}
    </Dialog>
  );
}
