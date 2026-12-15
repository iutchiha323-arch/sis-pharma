// Task 4.23.4.1. Presentational payment-dialog editor only.
// This component edits caller-owned drafts; it does not calculate totals, authorize credit, or save a sale.
import { View } from "react-native";
import type { Customer } from "@sis/core";
import {
  POS_PAYMENT_LINES_MAX,
  POS_PAYMENT_METHODS,
  layout,
  posPaymentMethodLabel,
  posPaymentWords,
  customerWords,
  space,
  type AppLanguage,
  type Notice,
  type PosPaymentDraftLine,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { Dialog } from "./components/Dialog";
import { TextField } from "./components/TextField";

export interface PosPaymentDialogProps {
  readonly visible: boolean;
  readonly language: AppLanguage;
  /** The invoice total, already formatted by the caller (the core decides the figure). */
  readonly totalText: string;
  readonly drafts: readonly PosPaymentDraftLine[];
  readonly busy: boolean;
  readonly error: Notice | null;
  readonly invalidAmountLine?: number | undefined;
  readonly invalidAmountMessage?: string | undefined;
  readonly customers: readonly Customer[];
  readonly customersLoading: boolean;
  readonly customersFailed: boolean;
  readonly customerQuery: string;
  readonly selectedCustomer: Customer | null;
  readonly onCustomerQueryChange: (query: string) => void;
  readonly onSelectCustomer: (customer: Customer | null) => void;
  readonly onAccount: () => void;
  readonly onChange: (index: number, patch: Partial<PosPaymentDraftLine>) => void;
  readonly onAdd: () => void;
  readonly onRemove: (index: number) => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/** Controlled editor. The parent owns draft state, customer selection and the single core save operation. */
export function PosPaymentDialog({
  visible, language, totalText, drafts, busy, error, invalidAmountLine, invalidAmountMessage,
  customers, customersLoading, customersFailed, customerQuery, selectedCustomer,
  onCustomerQueryChange, onSelectCustomer, onAccount, onChange, onAdd, onRemove, onConfirm, onCancel,
}: PosPaymentDialogProps) {
  const words = posPaymentWords(language);
  const customerText = customerWords(language);
  return (
    <Dialog
      visible={visible}
      kind="confirm"
      title={words.title}
      message={`${words.total}: ${totalText}`}
      confirmLabel={words.confirm}
      cancelLabel={words.cancel}
      busy={busy}
      confirmDisabled={busy || drafts.length > POS_PAYMENT_LINES_MAX}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <View style={{ gap: layout.itemGap }}>
        <Card variant="muted" elevation="none">
          <CardText role="bodySmall">{words.accountHint}</CardText>
        </Card>
        <NoticeCard notice={error} />
        <Card variant="muted" elevation="none">
          <CardText role="label">{words.customer}</CardText>
          <CardText role="bodySmall">{selectedCustomer?.name ?? words.noCustomer}</CardText>
          {selectedCustomer?.phone ? <CardText role="bodySmall">{selectedCustomer.phone}</CardText> : null}
          <Button
            label={words.clearCustomer}
            variant="ghost"
            disabled={busy || selectedCustomer === null}
            onPress={() => onSelectCustomer(null)}
            fullWidth
          />
          <TextField
            label={customerText.search}
            value={customerQuery}
            onChangeText={onCustomerQueryChange}
            kind="search"
            disabled={busy}
            maxLength={120}
          />
          {customersLoading ? <CardText role="bodySmall">{customerText.loading}</CardText> : null}
          {customersFailed ? <NoticeCard notice={{ status: "danger", text: customerText.loadFailed }} /> : null}
          {!customersLoading && !customersFailed && customers.length === 0 ? (
            <CardText role="bodySmall">{customerQuery.trim() === "" ? customerText.empty : customerText.noResults}</CardText>
          ) : null}
          {customers.map((customer) => (
            <Button
              key={customer.id}
              label={customer.phone ? `${customer.name} · ${customer.phone}` : customer.name}
              variant={selectedCustomer?.id === customer.id ? "primary" : "secondary"}
              disabled={busy}
              onPress={() => onSelectCustomer(customer)}
              fullWidth
            />
          ))}
        </Card>
        <Button label={words.accountSale} variant="secondary" disabled={busy} onPress={onAccount} fullWidth />
        {drafts.map((draft, index) => (
          <Card key={`payment-${index}`} variant="muted" elevation="none">
            <CardText role="label">{`${words.method} ${index + 1}`}</CardText>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
              {POS_PAYMENT_METHODS.map((method) => (
                <Button
                  key={method}
                  label={posPaymentMethodLabel(method, language)}
                  variant={draft.method === method ? "primary" : "secondary"}
                  disabled={busy}
                  onPress={() => onChange(index, { method })}
                />
              ))}
            </View>
            {/* kind "text" on purpose: the typed text is kept as typed and judged by parsePosPaymentAmount in the parent. */}
            <TextField
              label={`${words.amount} ${index + 1}`}
              value={draft.amountText}
              onChangeText={(amountText) => onChange(index, { amountText })}
              kind="text"
              keyboardType="number-pad"
              contentLanguage="en"
              hint={words.amountHint}
              error={invalidAmountLine === index ? invalidAmountMessage : undefined}
              disabled={busy}
              maxLength={30}
            />
            <Button
              label={words.removePayment}
              variant="ghost"
              disabled={busy || drafts.length <= 1}
              onPress={() => onRemove(index)}
              fullWidth
            />
          </Card>
        ))}
        <Button
          label={words.addPayment}
          variant="secondary"
          disabled={busy || drafts.length >= POS_PAYMENT_LINES_MAX}
          onPress={onAdd}
          fullWidth
        />
      </View>
    </Dialog>
  );
}
