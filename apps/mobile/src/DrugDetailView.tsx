// Task 4.7.5. One catalog entry with everything it holds, its source, and (for a person who holds `drugs.manage`) the way to edit it or
// to make it inactive or active again. An entry is never deleted. An empty field says "not entered": nothing is guessed or filled in.
// An entry from a documented source (task 6.7) keeps its data: only its status can be changed by hand. The core checks all of this again.
import { useState } from "react";
import { View } from "react-native";
import { setDrugEntryStatus, type DrugDetail } from "@sis/core";
import type { Storage } from "@sis/db";
import { drugDetailRows, drugFormWords, drugWords, errorCodeOf, isManualDrugSource, layout } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { CardText } from "./components/Card";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

interface Props {
  readonly storage: Storage;
  readonly entry: DrugDetail;
  /** Whether the person holds `drugs.manage`. */
  readonly canManage: boolean;
  readonly onEdit: () => void;
  /** The status was changed: the screen reads the entry and the list again. */
  readonly onChanged: () => void;
  readonly onClose: () => void;
}

export function DrugDetailView({ storage, entry, canManage, onEdit, onChanged, onClose }: Props) {
  const { language } = useLanguage();
  const words = drugWords(language);
  const formWords = drugFormWords(language);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const manual = isManualDrugSource(entry.source);

  async function toggleStatus(): Promise<void> {
    if (busy) return;
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem("forbidden"); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      await setDrugEntryStatus(storage, scope, entry.id, entry.status === "active" ? "inactive" : "active", entry.rowVersion);
      onChanged();
    } catch (error) {
      setProblem(errorCodeOf(error) ?? "failed"); // fixed words only
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{words.detailTitle}</CardText>
      {drugDetailRows(language, entry).map((row) => (
        <View key={row.key}>
          <CardText role="bodySmall" muted>{row.label}</CardText>
          <CardText muted={row.missing}>{row.value}</CardText>
        </View>
      ))}
      {canManage && !manual ? <NoticeCard notice={{ status: "info", text: formWords.importedNote }} /> : null}
      {problem !== null ? <NoticeCard notice={{ status: "danger", text: formWords.errors[problem] ?? formWords.errors["failed"] ?? words.detailFailed }} /> : null}
      {canManage && manual ? <Button label={words.edit} variant="secondary" disabled={busy} onPress={onEdit} fullWidth /> : null}
      {canManage ? (
        <Button label={entry.status === "active" ? words.disable : words.enable} variant="secondary" loading={busy}
          onPress={() => { void toggleStatus(); }} fullWidth />
      ) : null}
      <Button label={words.close} variant="ghost" disabled={busy} onPress={onClose} fullWidth />
    </View>
  );
}
