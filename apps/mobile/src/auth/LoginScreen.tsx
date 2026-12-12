// The sign-in screen (task 3.5). It asks for a username and a password and calls signIn (2.6.5 to 2.6.7): the attempt limit,
// the Argon2id check and the session are all done there. This screen only collects, waits and explains the answer in words.
// - The button is blocked while the check runs (the Argon2id work takes a moment), so a double tap cannot send two attempts.
// - After any answer the password field is emptied. Nothing typed is ever written to a log or kept after the screen is left.
import { useRef, useState } from "react";
import { View } from "react-native";
import { AUTH_TEXT, UNAVAILABLE_NOTICE, layout, loginFailureNotice, validateLoginForm, type FieldErrors, type Notice } from "@sis/ui";
import type { LoggedInUser } from "@sis/core";
import type { Storage } from "@sis/db";
import { Button } from "../components/Button";
import { TextField, type FieldInput } from "../components/TextField";
import { signIn } from "../session";
import { AuthLayout } from "./AuthLayout";
import { NoticeCard } from "./Notice";

export interface LoginScreenProps {
  readonly storage: Storage;
  /** A message from before the screen opened (session ended, owner just created). */
  readonly notice: Notice | null;
  readonly onSignedIn: (user: LoggedInUser) => void;
}

export function LoginScreen({ storage, notice, onSignedIn }: LoginScreenProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors<"username" | "password">>({});
  const [result, setResult] = useState<Notice | null>(null);
  const passwordRef = useRef<FieldInput | null>(null);
  const usernameRef = useRef<FieldInput | null>(null);

  async function submit(): Promise<void> {
    if (busy) return;
    const found = validateLoginForm({ username, password });
    setErrors(found);
    setResult(null);
    if (found.username !== undefined) { usernameRef.current?.focus(); return; }
    if (found.password !== undefined) { passwordRef.current?.focus(); return; }
    setBusy(true);
    try {
      const outcome = await signIn(storage, { username, password });
      setPassword("");
      if (outcome.ok) { onSignedIn(outcome.user); return; }
      setResult(loginFailureNotice(outcome));
    } catch {
      setPassword(""); // the reason is never shown or logged: it could carry what was typed
      setResult(UNAVAILABLE_NOTICE);
    }
    setBusy(false);
  }

  return (
    <AuthLayout title={AUTH_TEXT.loginTitle} intro={AUTH_TEXT.loginIntro}>
      <NoticeCard notice={result ?? notice} />
      <View style={{ gap: layout.itemGap }}>
        <TextField
          label={AUTH_TEXT.username} value={username} onChangeText={setUsername} error={errors.username} disabled={busy}
          contentLanguage="en" autoComplete="username" returnKeyType="next" inputRef={usernameRef}
          onSubmitEditing={() => passwordRef.current?.focus()}
        />
        <TextField
          label={AUTH_TEXT.password} value={password} onChangeText={setPassword} error={errors.password} disabled={busy} secure
          contentLanguage="en" autoComplete="current-password" returnKeyType="done" inputRef={passwordRef}
          onSubmitEditing={() => { void submit(); }}
        />
      </View>
      <Button label={AUTH_TEXT.loginButton} onPress={() => { void submit(); }} loading={busy} size="large" fullWidth />
    </AuthLayout>
  );
}
