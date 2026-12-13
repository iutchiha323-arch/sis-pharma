// The first-run screen (task 3.5): creates the pharmacy and its owner (task 2.6.4) when the database has no user yet.
// The core checks every field again and stores everything in one transaction; here the fields are only pre-checked for quick feedback.
// There is no default currency: the owner must choose one (the buttons only save typing).
// After the account exists the owner is signed in at once; if that step fails for any reason the sign-in screen opens instead.
import { useLanguage } from "../language";
import { authWords } from "@sis/ui";
import { useRef, useState } from "react";
import { View } from "react-native";
import {
  OWNER_FIELD_ORDER, QUICK_CURRENCIES, UNAVAILABLE_NOTICE, errorCodeOf, firstInvalid, layout, 
  type FieldErrors, type Notice, type OwnerField,
} from "@sis/ui";
import type { LoggedInUser } from "@sis/core";
import type { Storage } from "@sis/db";
import { Button } from "../components/Button";
import { Card, CardText } from "../components/Card";
import { TextField, type FieldInput } from "../components/TextField";
import { createFirstOwnerAccount } from "../owner";
import { signIn } from "../session";
import { AuthLayout } from "./AuthLayout";
import { NoticeCard } from "./Notice";

export interface OwnerSetupScreenProps {
  readonly storage: Storage;
  readonly onSignedIn: (user: LoggedInUser) => void;
  /** The owner exists but could not be signed in at once, or someone else already set the app up: go to the sign-in screen. */
  readonly onGoToLogin: (notice: Notice) => void;
}

export function OwnerSetupScreen({ storage, onSignedIn, onGoToLogin }: OwnerSetupScreenProps) {
  const { language } = useLanguage();
  const words = authWords(language);
  const [form, setForm] = useState({ pharmacyName: "", currencyCode: "", displayName: "", username: "", password: "", confirmPassword: "" });
  const [errors, setErrors] = useState<FieldErrors<OwnerField>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Notice | null>(null);
  const refs = {
    pharmacyName: useRef<FieldInput | null>(null), currencyCode: useRef<FieldInput | null>(null), displayName: useRef<FieldInput | null>(null),
    username: useRef<FieldInput | null>(null), password: useRef<FieldInput | null>(null), confirmPassword: useRef<FieldInput | null>(null),
  };
  const set = (key: OwnerField) => (text: string) => setForm((f) => ({ ...f, [key]: text }));
  const next = (key: OwnerField) => () => refs[key].current?.focus();

  async function submit(): Promise<void> {
    if (busy) return;
    const found = words.ownerErrors(form);
    setErrors(found);
    setResult(null);
    const wrong = firstInvalid(found, OWNER_FIELD_ORDER);
    if (wrong !== undefined) { refs[wrong].current?.focus(); return; }
    setBusy(true);
    try {
      await createFirstOwnerAccount(storage, {
        pharmacyName: form.pharmacyName, currencyCode: form.currencyCode, username: form.username, displayName: form.displayName, password: form.password,
      });
    } catch (error) {
      const code = errorCodeOf(error);
      setForm((f) => ({ ...f, password: "", confirmPassword: "" }));
      if (code === "already_setup") { onGoToLogin(words.ownerFailure(code)); return; }
      setResult(words.ownerFailure(code));
      setBusy(false);
      return;
    }
    // The account exists now. Sign in with the same words; any problem here only means "type them again on the sign-in screen".
    try {
      const outcome = await signIn(storage, { username: form.username, password: form.password });
      setForm((f) => ({ ...f, password: "", confirmPassword: "" }));
      if (outcome.ok) { onSignedIn(outcome.user); return; }
    } catch {
      setForm((f) => ({ ...f, password: "", confirmPassword: "" }));
    }
    onGoToLogin({ status: "success", text: words.text.setupDone });
  }

  return (
    <AuthLayout title={words.text.setupTitle} intro={words.text.setupIntro}>
      <NoticeCard notice={result} />
      <View style={{ gap: layout.itemGap }}>
        <TextField label={words.text.pharmacyName} value={form.pharmacyName} onChangeText={set("pharmacyName")} error={errors.pharmacyName} disabled={busy}
          returnKeyType="next" inputRef={refs.pharmacyName} onSubmitEditing={next("currencyCode")} />
        <TextField label={words.text.currency} value={form.currencyCode} onChangeText={(t) => set("currencyCode")(t.toUpperCase())} error={errors.currencyCode} disabled={busy}
          contentLanguage="en" maxLength={3} returnKeyType="next" inputRef={refs.currencyCode} onSubmitEditing={next("displayName")} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
          {QUICK_CURRENCIES.map((code) => (
            <Button key={code} label={form.currencyCode === code ? `${code} ✓` : code} variant={form.currencyCode === code ? "primary" : "secondary"}
              disabled={busy} onPress={() => set("currencyCode")(code)} />
          ))}
        </View>
        <TextField label={words.text.displayName} value={form.displayName} onChangeText={set("displayName")} error={errors.displayName} disabled={busy}
          returnKeyType="next" inputRef={refs.displayName} onSubmitEditing={next("username")} />
        <TextField label={words.text.username} value={form.username} onChangeText={set("username")} error={errors.username} disabled={busy}
          contentLanguage="en" autoComplete="username" returnKeyType="next" inputRef={refs.username} onSubmitEditing={next("password")} />
        <TextField label={words.text.password} value={form.password} onChangeText={set("password")} error={errors.password} disabled={busy} secure
          contentLanguage="en" autoComplete="new-password" returnKeyType="next" inputRef={refs.password} onSubmitEditing={next("confirmPassword")} />
        <TextField label={words.text.confirmPassword} value={form.confirmPassword} onChangeText={set("confirmPassword")} error={errors.confirmPassword} disabled={busy} secure
          contentLanguage="en" autoComplete="new-password" returnKeyType="done" inputRef={refs.confirmPassword} onSubmitEditing={() => { void submit(); }} />
      </View>
      <Card variant="muted" status="warning" elevation="none"><CardText role="bodySmall">{words.text.setupPasswordWarning}</CardText></Card>
      <Button label={words.text.setupButton} onPress={() => { void submit(); }} loading={busy} size="large" fullWidth />
    </AuthLayout>
  );
}
