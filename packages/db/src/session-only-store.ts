// Task 3.16.3. The raw store the web uses for the secret vault. The browser has no secure store (packages/ui/src/web-platform.ts),
// so the web keeps ONE thing here: the session token, in MEMORY ONLY (a variable inside this closure).
// - Not localStorage or sessionStorage: any script of the page can read them, and a token kept there would outlive the session.
// - Reloading or closing the page ends the session on the device (the person signs in again); the database row ends by the idle limit.
// - Every other secret (database key, audit key, audit checkpoint) is REFUSED: it is never kept, so it can never be kept somewhere
//   unsafe by accident. Reading any other name finds nothing.
// A cookie that scripts cannot read (httpOnly) needs the server: it belongs to stage 13.
import { secretName, type RawSecretStore } from "./secret-vault.ts";

export function createSessionOnlyStore(): RawSecretStore {
  const allowed = secretName({ kind: "session_token" });
  let held: string | null = null;
  const refuse = (): never => {
    throw new Error("web session store refused"); // fixed text: no name, no value
  };
  return {
    async get(name) {
      return name === allowed ? held : null;
    },
    async set(name, value) {
      if (name !== allowed) refuse();
      held = value;
    },
    async delete(name) {
      if (name !== allowed) refuse();
      held = null;
    },
  };
}
