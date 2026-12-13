// Task 4.7.5. The add and edit form of a catalog entry, BY HAND. The core checks every field, the permission `drugs.manage` and the stale-copy
// rule again and saves in one transaction. Only what the person typed is saved: a blank optional field stays empty, nothing is filled in,
// and the source is set by the core (always "manual" here), never sent by this form. An entry from a documented source is not edited here.
import { useState } from "react";
import { View } from "react-native";
import { createDrugEntry, updateDrugEntry, type DrugDetail } from "@sis/core";
import type { Storage } from "@sis/db";
import {
  DRUG_FORM_FIELDS, DRUG_FORM_MAX, EMPTY_DRUG_FORM, drugErrorOf, drugFormFrom, drugFormWords, drugWords, layout, parseDrugForm,
  type DrugFormField, type DrugFormValues,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

interface Props {
  readonly storage: Storage;
  /** null: a new entry. */
  readonly entry: DrugDetail | null;
  readonly onSaved: (kind: "added" | "updated" | "unchanged") => void;
  readonly onCancel: () => void;
}

interface Problem { readonly code: string; readonly field: DrugFormField | undefined }

export function DrugForm({ storage, entry, onSaved, onCancel }: Props) {
  const { language } = useLanguage();
  const words = drugFormWords(language);
  const labels = drugWords(language);
  const [values, setValues] = useState<DrugFormValues>(() => (entry === null ? EMPTY_DRUG_FORM() : drugFormFrom(entry)));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const message = problem === null ? undefined : (words.errors[problem.code] ?? words.errors["failed"]);
  const shown = (name: DrugFormField): string | undefined => (problem?.field === name ? message : undefined);
  const hintOf = (name: DrugFormField): string => (name === "brandName" ? words.brandHint : name === "barcode" ? words.barcodeHint : words.optionalHint);

  async function submit(): Promise<void> {
    if (busy) return;
    const parsed = parseDrugForm(values);
    if (!parsed.ok) { setProblem({ code: parsed.code, field: parsed.field }); return; }
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem({ code: "forbidden", field: undefined }); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      if (entry === null) {
        await createDrugEntry(storage, scope, parsed.value);
        onSaved("added");
      } else {
        const result = await updateDrugEntry(storage, scope, entry.id, { ...parsed.value, expectedVersion: entry.rowVersion });
        onSaved(result.changed ? "updated" : "unchanged");
      }
    } catch (error) {
      setProblem(drugErrorOf(error)); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{entry === null ? words.open : words.edit}</CardText>
      <CardText role="bodySmall" muted>{words.manualNote}</CardText>
      {DRUG_FORM_FIELDS.map((name) => (
        <TextField key={name} label={labels[name]} value={values[name]} onChangeText={(text) => setValues((v) => ({ ...v, [name]: text }))}
          disabled={busy} maxLength={DRUG_FORM_MAX[name]} hint={hintOf(name)} error={shown(name)} {...(name === "barcode" ? { contentLanguage: "en" as const } : {})} />
      ))}
      {problem !== null && problem.field === undefined && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      <Button label={entry === null ? words.save : words.saveChanges} onPress={() => { void submit(); }} loading={busy} fullWidth />
      <Button label={words.cancel} variant="secondary" disabled={busy} onPress={onCancel} fullWidth />
    </View>
  );
}
