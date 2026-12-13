// Task 4.2. The edit-user form. The core checks every field and the permissions again and saves in one transaction.
import { useState } from "react";
import { View } from "react-native";
import { ASSIGNABLE_ROLES, sellerCodeOf, updateUser, type UserSummary } from "@sis/core";
import type { Storage } from "@sis/db";
import { errorCodeOf, layout, userErrorField, userFormWords, usersWords } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

interface Props {
  readonly storage: Storage;
  readonly user: UserSummary;
  readonly canAssignRoles: boolean;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

export function EditUserForm({ storage, user, canAssignRoles, onSaved, onCancel }: Props) {
  const { language } = useLanguage();
  const words = userFormWords(language);
  const roleNames = usersWords(language).roles;
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username);
  const [role, setRole] = useState(user.roles[0] ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const roleEditable = canAssignRoles && !user.roles.includes("owner");
  const field = problem === null ? undefined : userErrorField(problem);
  const shown = problem === "forbidden" ? "update_forbidden" : problem === "failed" ? "update_failed" : problem;
  const message = shown === null ? undefined : (words.errors[shown] ?? words.errors["update_failed"]);

  async function submit(): Promise<void> {
    if (busy) return;
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem("forbidden"); return; }
      const { pharmacyId, userId } = check.session;
      await updateUser({ store: storage }, { pharmacyId, userId }, user.id,
        { username, displayName, role: roleEditable && role !== user.roles[0] ? role : undefined });
      onSaved();
    } catch (error) {
      setProblem(errorCodeOf(error) ?? "failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{words.edit}</CardText>
      <CardText role="bodySmall">{`${words.sellerCode}: ${sellerCodeOf(user.id)}`}</CardText>
      <TextField label={words.displayName} value={displayName} onChangeText={setDisplayName} disabled={busy}
        error={field === "displayName" ? message : undefined} />
      <TextField label={words.username} value={username} onChangeText={setUsername} disabled={busy} contentLanguage="en"
        error={field === "username" ? message : undefined} />
      {roleEditable ? (
        <>
          <CardText role="label">{words.role}</CardText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
            {ASSIGNABLE_ROLES.map((name) => (
              <Button key={name} label={role === name ? `${roleNames[name] ?? name} ✓` : (roleNames[name] ?? name)}
                variant={role === name ? "primary" : "secondary"} disabled={busy} onPress={() => setRole(name)} />
            ))}
          </View>
        </>
      ) : null}
      {problem !== null && field === undefined && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      <Button label={words.saveChanges} onPress={() => { void submit(); }} loading={busy} fullWidth />
      <Button label={words.cancel} variant="secondary" onPress={onCancel} disabled={busy} fullWidth />
    </View>
  );
}
