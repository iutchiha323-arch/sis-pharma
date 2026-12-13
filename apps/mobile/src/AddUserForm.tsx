// Task 4.1.3. The add-user form. The core checks every field and the permissions again and saves in one transaction.
import { useState } from "react";
import { View } from "react-native";
import { ASSIGNABLE_ROLES, createUser } from "@sis/core";
import type { Storage } from "@sis/db";
import { errorCodeOf, layout, userErrorField, userFormWords, usersWords } from "@sis/ui";
import { getPasswordDeps } from "./argon2";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

const EMPTY = { displayName: "", username: "", password: "", confirm: "" };

export function AddUserForm({ storage, onAdded }: { readonly storage: Storage; readonly onAdded: () => void }) {
  const { language } = useLanguage();
  const words = userFormWords(language);
  const roleNames = usersWords(language).roles;
  const [form, setForm] = useState(EMPTY);
  const [role, setRole] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof EMPTY) => (text: string) => setForm((f) => ({ ...f, [key]: text }));
  const field = problem === null ? undefined : userErrorField(problem);
  const message = problem === null ? undefined : (words.errors[problem] ?? words.errors["failed"]);

  async function submit(): Promise<void> {
    if (busy) return;
    if (form.password !== form.confirm) { setProblem("password_mismatch"); return; }
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem("forbidden"); return; }
      const { pharmacyId, userId } = check.session;
      await createUser({ ...getPasswordDeps(), store: storage }, { pharmacyId, userId },
        { username: form.username, displayName: form.displayName, password: form.password, role });
      setForm(EMPTY);
      onAdded();
    } catch (error) {
      setForm((f) => ({ ...f, password: "", confirm: "" }));
      setProblem(errorCodeOf(error) ?? "failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: layout.itemGap }}>
      <TextField label={words.displayName} value={form.displayName} onChangeText={set("displayName")} disabled={busy}
        error={field === "displayName" ? message : undefined} />
      <TextField label={words.username} value={form.username} onChangeText={set("username")} disabled={busy} contentLanguage="en"
        error={field === "username" ? message : undefined} />
      <TextField label={words.password} value={form.password} onChangeText={set("password")} disabled={busy} secure contentLanguage="en"
        autoComplete="new-password" error={field === "password" ? message : undefined} />
      <TextField label={words.confirm} value={form.confirm} onChangeText={set("confirm")} disabled={busy} secure contentLanguage="en"
        autoComplete="new-password" error={field === "confirm" ? message : undefined} />
      <CardText role="label">{words.role}</CardText>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
        {ASSIGNABLE_ROLES.map((name) => (
          <Button key={name} label={role === name ? `${roleNames[name] ?? name} ✓` : (roleNames[name] ?? name)}
            variant={role === name ? "primary" : "secondary"} disabled={busy} onPress={() => setRole(name)} />
        ))}
      </View>
      {problem !== null && field === undefined && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      <Button label={words.save} onPress={() => { void submit(); }} loading={busy} fullWidth />
    </View>
  );
}
