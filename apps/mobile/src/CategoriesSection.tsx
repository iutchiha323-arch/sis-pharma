// Task 4.3. The categories list and its form. The core and the storage layer check the permissions again.
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { createCategory, listCategories, updateCategory, type Category } from "@sis/core";
import type { Storage } from "@sis/db";
import { categoryWords, errorCodeOf, layout, type ColumnDef } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

type State =
  | { readonly name: "hidden" | "loading" | "failed" }
  | { readonly name: "ready"; readonly categories: readonly Category[] };

/** `null`: the form is closed. `target: null`: a new category. */
type Form = { readonly target: Category | null; readonly name: string } | null;

export function CategoriesSection({ storage }: { readonly storage: Storage }) {
  const words = categoryWords(useLanguage().language);
  const [state, setState] = useState<State>({ name: "hidden" });
  const [attempt, setAttempt] = useState(0);
  const [canManage, setCanManage] = useState(false);
  const [form, setForm] = useState<Form>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const show = (next: State) => { if (active) setState(next); };
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return show({ name: "hidden" });
        const { pharmacyId, userId } = check.session;
        const granted = await storage.permissionsOf(pharmacyId, userId);
        if (!granted.has("categories.manage") && !granted.has("products.view")) return show({ name: "hidden" });
        if (active) setCanManage(granted.has("categories.manage"));
        show({ name: "loading" });
        show({ name: "ready", categories: await listCategories(storage, { pharmacyId, userId }) });
      } catch {
        show({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, attempt]);

  if (state.name === "hidden") return null;

  function open(target: Category | null): void {
    setProblem(null);
    setSaved(false);
    setForm({ target, name: target?.name ?? "" });
  }

  async function save(change: "name" | "status"): Promise<void> {
    if (busy || form === null) return;
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem("forbidden"); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      const { target, name } = form;
      if (target === null) await createCategory(storage, scope, name);
      else await updateCategory(storage, scope, target.id, change === "name" ? { name } : { status: target.status === "active" ? "inactive" : "active" });
      setForm(null);
      setSaved(true);
      retry();
    } catch (error) {
      setProblem(errorCodeOf(error) ?? "failed");
    } finally {
      setBusy(false);
    }
  }

  const columns: readonly ColumnDef<Category>[] = [
    { id: "name", header: words.name, kind: "text", value: (c) => c.name, sortable: true, primary: true, weight: 2 },
    { id: "status", header: words.status, kind: "text", value: (c) => words.statuses[c.status] ?? c.status, sortable: true },
  ];
  const message = problem === null ? undefined : (words.errors[problem] ?? words.errors["failed"]);
  const nameProblem = problem === "name_invalid" || problem === "name_taken";

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      {state.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {state.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.loadFailed }} />
          <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
        </>
      ) : null}
      {saved ? <NoticeCard notice={{ status: "success", text: words.saved }} /> : null}
      {canManage && form === null ? <Button label={words.add} variant="secondary" onPress={() => open(null)} fullWidth /> : null}
      {form !== null ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="label">{form.target === null ? words.add : words.edit}</CardText>
          <TextField label={words.name} value={form.name} onChangeText={(name) => setForm({ target: form.target, name })} disabled={busy}
            error={nameProblem ? message : undefined} />
          {problem !== null && !nameProblem && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
          <Button label={words.save} onPress={() => { void save("name"); }} loading={busy} fullWidth />
          {form.target !== null ? (
            <Button label={form.target.status === "active" ? words.disable : words.enable} variant="secondary" disabled={busy}
              onPress={() => { void save("status"); }} fullWidth />
          ) : null}
          <Button label={words.cancel} variant="secondary" disabled={busy} onPress={() => setForm(null)} fullWidth />
        </View>
      ) : null}
      {state.name === "ready" && state.categories.length === 0 ? <CardText role="bodySmall">{words.empty}</CardText> : null}
      {state.name === "ready" && state.categories.length > 0 ? (
        <DataList embedded columns={columns} rows={state.categories} keyOf={(c) => c.id} onPressRow={canManage ? open : undefined} />
      ) : null}
    </Card>
  );
}
