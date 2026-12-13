// Sign-in and owner setup words in both languages (task 3.15.2). The DECISIONS stay in auth-screen.ts; only the words change here.
import {
  AUTH_LIMITS as L, AUTH_TEXT, loginFailureNotice, ownerSetupFailureNotice, sessionEndNotice, validateLoginForm, validateOwnerForm,
  type FieldErrors, type LoginForm, type LoginOutcome, type Notice, type OwnerField, type OwnerForm,
} from "./auth-screen.ts";

const TEXT_EN: Readonly<Record<keyof typeof AUTH_TEXT, string>> = Object.freeze({
  brand: "SIS PHARMA",
  tagline: "Pharmacy management",
  loginTitle: "Sign in",
  loginIntro: "Enter your username and password to continue.",
  username: "Username",
  password: "Your password",
  showPassword: "Show",
  hidePassword: "Hide",
  loginButton: "Sign in",
  setupTitle: "Pharmacy setup",
  setupIntro: "This is the first time the app is opened. Create the owner account to start.",
  pharmacyName: "Pharmacy name",
  currency: "Currency (three-letter code)",
  displayName: "Your display name",
  confirmPassword: "Confirm password",
  setupButton: "Create owner account",
  setupPasswordWarning: "There is currently no way to recover the password. Keep it in a safe place.",
  setupDone: "The owner account was created. Sign in to continue.",
  alreadySetup: "The pharmacy is already set up. Sign in with your account.",
  unavailable: "Could not check right now. You were not refused: try again.",
  setupUnavailable: "Could not create the account. Nothing was saved. Try again.",
  openFailed: "Could not open the database. Nothing was deleted or changed. Try again.",
  retry: "Retry",
  loading: "Loading…",
});

const unit = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Rounds up, like the Arabic words. */
function retryAfterEn(ms: number): string {
  const seconds = Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 1000) : 1;
  return seconds < 60 ? `in ${unit(seconds, "second")}` : `in ${unit(Math.ceil(seconds / 60), "minute")}`;
}

function loginFailureEn(o: LoginOutcome): Notice {
  const { status } = loginFailureNotice(o);
  switch (o.reason) {
    case "invalid_credentials": return { status, text: "Wrong username or password." };
    case "account_disabled": return { status, text: "This account is disabled. Ask the pharmacy owner." };
    case "account_locked": return { status, text: "This account is locked. Ask the pharmacy owner." };
    case "too_many_attempts": return { status, text: `Too many wrong attempts. Try again ${retryAfterEn(o.retryAfterMs)}.` };
  }
}

const SESSION_EN: Readonly<Record<string, string>> = {
  expired: "Your session ended. Sign in again.",
  revoked: "This session was ended. Sign in again.",
  user_inactive: "This account is no longer active. Ask the pharmacy owner.",
};

function sessionEndEn(reason: string): Notice | null {
  const ar = sessionEndNotice(reason);
  return ar === null ? null : { status: ar.status, text: SESSION_EN[reason] ?? TEXT_EN.loginIntro };
}

function loginErrorsEn(form: LoginForm): FieldErrors<"username" | "password"> {
  const ar = validateLoginForm(form);
  const out: FieldErrors<"username" | "password"> = {};
  if (ar.username !== undefined) out.username = "Enter your username.";
  if (ar.password !== undefined) out.password = "Enter your password.";
  return out;
}

const SHORT = `The password is shorter than ${L.passwordMin} characters.`;
const LONG = `The password is longer than ${L.passwordMax} characters.`;
const SAME = "The password must not match the username.";

function ownerErrorsEn(form: OwnerForm): FieldErrors<OwnerField> {
  const ar = validateOwnerForm(form);
  const length = [...form.password.normalize("NFC")].length;
  const words: Readonly<Record<OwnerField, string>> = {
    pharmacyName: `Enter the pharmacy name (up to ${L.pharmacyNameMax} characters).`,
    currencyCode: "Enter a three-letter currency code, such as YER.",
    displayName: `Enter your name (up to ${L.displayNameMax} characters).`,
    username: `Username: ${L.usernameMin} to ${L.usernameMax} letters, digits, dots, dashes or underscores, no spaces.`,
    password: length < L.passwordMin ? SHORT : length > L.passwordMax ? LONG : SAME,
    confirmPassword: "The two passwords do not match.",
  };
  const out: FieldErrors<OwnerField> = {};
  for (const key of Object.keys(ar) as OwnerField[]) out[key] = words[key];
  return out;
}

const SETUP_EN: Readonly<Record<string, string>> = {
  pharmacy_name_invalid: "The pharmacy name is not valid.",
  currency_invalid: "The currency code is not valid.",
  username_invalid: "The username is not valid.",
  display_name_invalid: "The display name is not valid.",
  password_same_as_username: SAME,
  password_too_short: SHORT,
  password_too_long: LONG,
  password_invalid: "The password contains a character that is not accepted.",
  already_setup: TEXT_EN.alreadySetup,
};

function ownerFailureEn(code: string | undefined): Notice {
  const { status } = ownerSetupFailureNotice(code);
  return { status, text: (code === undefined ? undefined : SETUP_EN[code]) ?? TEXT_EN.setupUnavailable };
}

const AR = Object.freeze({
  text: AUTH_TEXT as Readonly<Record<keyof typeof AUTH_TEXT, string>>,
  loginFailure: loginFailureNotice, sessionEnd: sessionEndNotice, loginErrors: validateLoginForm,
  ownerErrors: validateOwnerForm, ownerFailure: ownerSetupFailureNotice,
});
const EN: typeof AR = Object.freeze({
  text: TEXT_EN, loginFailure: loginFailureEn, sessionEnd: sessionEndEn, loginErrors: loginErrorsEn,
  ownerErrors: ownerErrorsEn, ownerFailure: ownerFailureEn,
});

/** Everything the two screens say, in one language. Anything but "en" gives Arabic. */
export function authWords(language: string): typeof AR {
  return language === "en" ? EN : AR;
}
