// Task 4.1.2. The users list. Shown only to a person who holds `users.view`; the storage layer checks it again on every read.
import { useCallback, useEffect, useState } from "react";
import { listUsers, sellerCodeOf, type UserSummary } from "@sis/core";
import type { Storage } from "@sis/db";
import { userFormWords, usersWords, type ColumnDef } from "@sis/ui";
import { AddUserForm } from "./AddUserForm";
import { EditUserForm } from "./EditUserForm";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

type State =
  | { readonly name: "hidden" | "loading" | "failed" }
  | { readonly name: "ready"; readonly users: readonly UserSummary[] };

export function UsersSection({ storage }: { readonly storage: Storage }) {
  const words = usersWords(useLanguage().language);
  const [state, setState] = useState<State>({ name: "hidden" });
  const [attempt, setAttempt] = useState(0);
  const [canAdd, setCanAdd] = useState(false);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const [access, setAccess] = useState({ edit: false, roles: false, userId: "" });
  const [editing, setEditing] = useState<UserSummary | null>(null);
  const [updated, setUpdated] = useState(false);
  const formWords = userFormWords(useLanguage().language);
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
        if (!granted.has("users.view")) return show({ name: "hidden" });
        if (active) setCanAdd(granted.has("users.create") && granted.has("users.assign_roles"));
        if (active) setAccess({ edit: granted.has("users.update"), roles: granted.has("users.assign_roles"), userId });
        show({ name: "loading" });
        show({ name: "ready", users: await listUsers(storage, { pharmacyId, userId }, { limit: 1000 }) });
      } catch {
        show({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, attempt]);

  if (state.name === "hidden") return null;

  const columns: readonly ColumnDef<UserSummary>[] = [
    { id: "name", header: words.name, kind: "text", value: (u) => u.displayName, sortable: true, primary: true, weight: 2 },
    { id: "username", header: words.username, kind: "code", value: (u) => u.username, sortable: true },
    { id: "role", header: words.role, kind: "text", value: (u) => u.roles.map((r) => words.roles[r] ?? r).join(" + ") || null, sortable: true },
    { id: "seller", header: formWords.sellerCode, kind: "code", value: (u) => sellerCodeOf(u.id) },
    { id: "status", header: words.status, kind: "text", value: (u) => words.statuses[u.status] ?? u.status, sortable: true },
  ];

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      {state.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {state.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.failed }} />
          <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
        </>
      ) : null}
      {added ? <NoticeCard notice={{ status: "success", text: formWords.added }} /> : null}
      {canAdd ? <Button label={adding ? formWords.cancel : formWords.open} variant="secondary" onPress={() => { setAdded(false); setUpdated(false); setEditing(null); setAdding(!adding); }} fullWidth /> : null}
      {adding ? <AddUserForm storage={storage} onAdded={() => { setAdding(false); setAdded(true); retry(); }} /> : null}
      {updated ? <NoticeCard notice={{ status: "success", text: formWords.updated }} /> : null}
      {editing !== null ? (
        <EditUserForm key={editing.id} storage={storage} user={editing} canAssignRoles={access.roles}
          onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); setUpdated(true); retry(); }} />
      ) : null}
      {state.name === "ready" ? (
        <DataList embedded columns={columns} rows={state.users} keyOf={(u) => u.id}
          onPressRow={access.edit ? (u) => {
            // The owner account opens for its holder only; the core checks this again.
            if (u.roles.includes("owner") && u.id !== access.userId) return;
            setAdded(false); setUpdated(false); setAdding(false); setEditing(u);
          } : undefined} />
      ) : null}
    </Card>
  );
}
