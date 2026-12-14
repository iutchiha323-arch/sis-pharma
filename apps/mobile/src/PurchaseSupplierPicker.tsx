// Task 4.16.5.4. The supplier list inside the purchase form: a search of ACTIVE suppliers; a tap chooses one. Read only.
// The core checks the permission again. Nothing typed is shown in an error or logged.
import { useEffect, useState } from "react";
import { View } from "react-native";
import { listSuppliers, type SupplierPage } from "@sis/core";
import type { Storage } from "@sis/db";
import { layout, purchaseDocFormWords } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

const STEP = 20;
const WAIT_MS = 300; // search after the typing pauses

type State =
  | { readonly name: "loading" | "failed" }
  | { readonly name: "ready"; readonly page: SupplierPage; readonly query: string };

interface Props {
  readonly storage: Storage;
  readonly busy: boolean;
  readonly onPick: (supplier: { readonly id: string; readonly name: string }) => void;
  readonly onClose: () => void;
}

export function PurchaseSupplierPicker({ storage, busy, onPick, onClose }: Props) {
  const { language } = useLanguage();
  const words = purchaseDocFormWords(language);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [state, setState] = useState<State>({ name: "loading" });

  useEffect(() => {
    let active = true; // an older, slower search must not replace a newer one
    const show = (next: State) => { if (active) setState(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "failed" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", query, page: await listSuppliers(storage, { pharmacyId, userId }, { query, status: "active", limit }) });
        } catch {
          show({ name: "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, query, limit]);

  return (
    <View style={{ gap: layout.itemGap }}>
      <TextField label={words.supplierSearch} value={query} kind="search" disabled={busy} onChangeText={(text) => { setQuery(text); setLimit(STEP); }} />
      {state.name === "loading" ? <CardText role="bodySmall">{words.supplierLoading}</CardText> : null}
      {state.name === "failed" ? <NoticeCard notice={{ status: "danger", text: words.supplierFailed }} /> : null}
      {state.name === "ready" && state.page.total === 0 ? <CardText role="bodySmall">{state.query.trim() === "" ? words.supplierEmpty : words.supplierNoMatch}</CardText> : null}
      {state.name === "ready" ? state.page.items.map((s) => (
        <Card key={s.id} elevation="none" onPress={busy ? undefined : () => onPick({ id: s.id, name: s.name })} accessibilityLabel={s.name}>
          <CardText role="label">{s.name}</CardText>
          {s.phone !== null ? <CardText role="bodySmall" muted>{s.phone}</CardText> : null}
        </Card>
      )) : null}
      {state.name === "ready" && state.page.total > state.page.items.length ? (
        <Button label={words.supplierMore} variant="secondary" disabled={busy} onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
      <Button label={words.closePicker} variant="ghost" disabled={busy} onPress={onClose} fullWidth />
    </View>
  );
}
