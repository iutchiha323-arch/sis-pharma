// Task 4.9. The customers list, its search and its form. The core and the storage layer check the permissions again.
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { createCustomer, listCustomers, updateCustomer, type Customer, type CustomerFilter, type CustomerPage } from "@sis/core";
import type { Storage } from "@sis/db";
import {
  EMPTY_CUSTOMER_FORM, errorCodeOf, layout, parseCustomerForm, customerErrorField, customerFormFrom, customerWords,
  type ColumnDef, type CustomerFormValues,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

const STEP = 100;

type State =
  | { readonly name: "hidden" | "loading" | "failed" }
  | { readonly name: "ready"; readonly page: CustomerPage };

/** `null`: the form is closed. `target: null`: a new customer. */
type Form = { readonly target: Customer | null; readonly values: CustomerFormValues } | null;

export function CustomersSection({ storage }: { readonly storage: Storage }) {
  const words = customerWords(useLanguage().language);
  const [state, setState] = useState<State>({ name: "hidden" });
  const [attempt, setAttempt] = useState(0);
  const [canManage, setCanManage] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<CustomerFilter>("active");
  const [limit, setLimit] = useState(STEP);
  const [form, setForm] = useState<Form>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<"added" | "updated" | "unchanged" | "statusChanged" | null>(null);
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
        if (!granted.has("customers.view") && !granted.has("customers.manage")) return show({ name: "hidden" });
        if (active) setCanManage(granted.has("customers.manage"));
        show({ name: "loading" });
        show({ name: "ready", page: await listCustomers(storage, { pharmacyId, userId }, { query, status: filter, limit }) });
      } catch {
        show({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, attempt, query, filter, limit]);

  if (state.name === "hidden") return null;

  function open(target: Customer | null): void {
    setProblem(null);
    setNotice(null);
    setForm({ target, values: target === null ? EMPTY_CUSTOMER_FORM : customerFormFrom(target) });
  }

  function change(patch: Partial<CustomerFormValues>): void {
    setForm((f) => (f === null ? f : { target: f.target, values: { ...f.values, ...patch } }));
  }

  async function save(kind: "fields" | "status"): Promise<void> {
    if (busy || form === null) return;
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem("forbidden"); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      const { target, values } = form;
      const parsed = parseCustomerForm(values);
      let done: "added" | "updated" | "unchanged" | "statusChanged";
      if (target === null) {
        await createCustomer(storage, scope, parsed);
        done = "added";
      } else if (kind === "status") {
        const { changed } = await updateCustomer(storage, scope, target.id, { status: target.status === "active" ? "inactive" : "active", expectedVersion: target.version });
        done = changed ? "statusChanged" : "unchanged";
      } else {
        const { changed } = await updateCustomer(storage, scope, target.id, { ...parsed, expectedVersion: target.version });
        done = changed ? "updated" : "unchanged";
      }
      setForm(null);
      setNotice(done);
      retry();
    } catch (error) {
      setProblem(errorCodeOf(error) ?? "failed");
    } finally {
      setBusy(false);
    }
  }

  const columns: readonly ColumnDef<Customer>[] = [
    { id: "name", header: words.name, kind: "text", value: (s) => s.name, sortable: true, primary: true, weight: 2 },
    { id: "phone", header: words.phone, kind: "text", value: (s) => s.phone },
    { id: "status", header: words.status, kind: "text", value: (s) => words.statuses[s.status] ?? s.status, sortable: true },
  ];
  const message = problem === null ? undefined : (words.errors[problem] ?? words.errors["failed"]);
  const field = problem === null ? undefined : customerErrorField(problem);
  const shown = (name: typeof field): string | undefined => (field === name ? message : undefined);
  const filters: readonly { readonly id: CustomerFilter; readonly label: string }[] = [
    { id: "active", label: words.filterActive }, { id: "inactive", label: words.filterInactive }, { id: "all", label: words.filterAll },
  ];
  const page = state.name === "ready" ? state.page : null;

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
      {notice !== null ? <NoticeCard notice={{ status: "success", text: words[notice] }} /> : null}
      {canManage && form === null ? <Button label={words.add} variant="secondary" onPress={() => open(null)} fullWidth /> : null}
      {form !== null ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="label">{form.target === null ? words.add : words.edit}</CardText>
          <TextField label={words.name} value={form.values.name} onChangeText={(name) => change({ name })} disabled={busy} error={shown("name")} />
          <TextField label={words.phone} value={form.values.phone} onChangeText={(phone) => change({ phone })} disabled={busy} kind="phone" error={shown("phone")} />
          <TextField label={words.address} value={form.values.address} onChangeText={(address) => change({ address })} disabled={busy} error={shown("address")} />
          <TextField label={words.notes} value={form.values.notes} onChangeText={(notes) => change({ notes })} disabled={busy} kind="multiline" error={shown("notes")} />
          {problem !== null && field === undefined && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
          <Button label={form.target === null ? words.save : words.saveChanges} onPress={() => { void save("fields"); }} loading={busy} fullWidth />
          {form.target !== null ? (
            <Button label={form.target.status === "active" ? words.disable : words.enable} variant="secondary" disabled={busy}
              onPress={() => { void save("status"); }} fullWidth />
          ) : null}
          <Button label={words.cancel} variant="secondary" disabled={busy} onPress={() => setForm(null)} fullWidth />
        </View>
      ) : null}
      <TextField label={words.search} value={query} kind="search" onChangeText={(text) => { setQuery(text); setLimit(STEP); }} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
        {filters.map((f) => (
          <Button key={f.id} label={filter === f.id ? `${f.label} ✓` : f.label} variant={filter === f.id ? "primary" : "secondary"}
            onPress={() => { setFilter(f.id); setLimit(STEP); }} />
        ))}
      </View>
      {page !== null && page.total === 0 ? <CardText role="bodySmall">{query.trim() === "" && filter === "all" ? words.empty : words.noResults}</CardText> : null}
      {page !== null && page.items.length > 0 ? (
        <DataList embedded columns={columns} rows={page.items} keyOf={(s) => s.id} onPressRow={canManage ? open : undefined} />
      ) : null}
      {page !== null && page.total > page.items.length ? (
        <Button label={words.more} variant="secondary" onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
    </Card>
  );
}
