import { describe, expect, it } from "vitest";
import { createFirstOwner, type OwnerSetupDeps, type OwnerSetupInput } from "../src/owner-setup.ts";
import type { Argon2idEngine } from "../src/password.ts";
import { DEFAULT_ACCESS_CATALOG } from "../src/permissions.ts";

// Test double only: NOT a real hash.
const engine: Argon2idEngine = {
  async hash(password, salt, params, length) {
    let h = params.memoryKiB;
    const mix = (b: number) => { h = Math.imul(h ^ b, 16777619) >>> 0; };
    password.forEach(mix);
    salt.forEach(mix);
    return Uint8Array.from({ length }, (_, i) => { mix(i); return (h & 255) || 1; });
  },
};

type Call = Parameters<OwnerSetupDeps["store"]["setupFirstOwner"]>[0];
function setup(fail?: unknown) {
  const calls: Call[] = [];
  const deps: OwnerSetupDeps = {
    engine,
    randomBytes: (n) => new Uint8Array(n).fill(9),
    store: {
      async setupFirstOwner(values) {
        calls.push(values);
        if (fail !== undefined) throw fail;
        return { pharmacyId: "p", userId: "u", roleId: "r" };
      },
    },
  };
  return { deps, calls };
}
const input: OwnerSetupInput = {
  pharmacyName: "  صيدلية   الأمل ", currencyCode: " yer ", username: " Ahmed.01 ",
  displayName: " أحمد  علي ", password: "correct horse 1",
};

describe("first owner setup", () => {
  it("stores normalized values and only the hash of the password", async () => {
    const { deps, calls } = setup();
    expect(await createFirstOwner(deps, input)).toEqual({ pharmacyId: "p", userId: "u", roleId: "r" });
    expect(calls.length).toBe(1);
    const call = calls[0] as Call;
    expect(call.pharmacy).toEqual({ name: "صيدلية الأمل", currency_code: "YER" });
    expect(call.owner.username).toBe("Ahmed.01");
    expect(call.owner.display_name).toBe("أحمد علي");
    expect(call.owner.password_hash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
    expect(JSON.stringify(call).includes(input.password)).toBe(false);
  });

  it("accepts an Arabic username and normalizes it to NFC", async () => {
    const { deps, calls } = setup();
    await createFirstOwner(deps, { ...input, username: "\u0627\u0654\u062D\u0645\u062F1" });
    expect((calls[0] as Call).owner.username).toBe("\u0623\u062D\u0645\u062F1");
  });

  it("rejects bad fields without touching the store", async () => {
    const { deps, calls } = setup();
    const bad: [Partial<OwnerSetupInput>, string][] = [
      [{ pharmacyName: "   " }, "pharmacy_name_invalid"],
      [{ pharmacyName: "x".repeat(121) }, "pharmacy_name_invalid"],
      [{ currencyCode: "" }, "currency_invalid"],
      [{ currencyCode: "YE" }, "currency_invalid"],
      [{ currencyCode: "Y3R" }, "currency_invalid"],
      [{ username: "ab" }, "username_invalid"],
      [{ username: "has space" }, "username_invalid"],
      [{ username: "bad\u200Fname" }, "username_invalid"],
      [{ username: "x".repeat(51) }, "username_invalid"],
      [{ displayName: "" }, "display_name_invalid"],
      [{ displayName: "a\u0000b" }, "display_name_invalid"],
      [{ username: "Ahmed.01", password: "ahmed.01" }, "password_same_as_username"],
    ];
    for (const [patch, expected] of bad) {
      await expect(createFirstOwner(deps, { ...input, ...patch })).rejects.toMatchObject({ code: expected });
    }
    await expect(createFirstOwner(deps, { ...input, password: "short" })).rejects.toMatchObject({ code: "password_too_short" });
    expect(calls.length).toBe(0);
  });

  it("asks storage to install the default roles and permissions with the owner", async () => {
    const { deps, calls } = setup();
    await createFirstOwner(deps, input);
    expect((calls[0] as Call).access).toBe(DEFAULT_ACCESS_CATALOG);
  });

  it("reports a repeated setup", async () => {
    const { deps } = setup({ code: "already_setup" });
    await expect(createFirstOwner(deps, input)).rejects.toMatchObject({ code: "already_setup" });
  });

  it("hides storage failures and never leaks the password or hash", async () => {
    const { deps } = setup(new Error(`boom ${input.password}`));
    const error = await createFirstOwner(deps, input).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "setup_failed" });
    expect(String((error as Error).message).includes(input.password)).toBe(false);
    expect((error as Error).cause).toBe(undefined);
  });
});
