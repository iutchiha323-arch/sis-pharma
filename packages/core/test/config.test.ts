import { describe, expect, it } from "vitest";
import { CONFIG_DEFAULTS, ConfigError, LOG_LEVELS, NODE_ENVS, loadConfig } from "../src/config.ts";

/** Runs loadConfig and returns the error it throws (fails the test if it does not throw). */
function failure(source: Record<string, string | undefined>): ConfigError {
  try {
    loadConfig(source);
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    return e as ConfigError;
  }
  throw new Error("expected loadConfig to throw");
}

describe("loadConfig: defaults", () => {
  it("an empty source gives the safe defaults (production, info)", () => {
    expect(loadConfig({})).toEqual({ nodeEnv: "production", logLevel: "info" });
    expect(CONFIG_DEFAULTS).toEqual({ NODE_ENV: "production", LOG_LEVEL: "info" });
  });

  it("variables set to undefined count as absent", () => {
    expect(loadConfig({ NODE_ENV: undefined, LOG_LEVEL: undefined })).toEqual({ nodeEnv: "production", logLevel: "info" });
  });

  it("each variable defaults on its own", () => {
    expect(loadConfig({ NODE_ENV: "development" })).toEqual({ nodeEnv: "development", logLevel: "info" });
    expect(loadConfig({ LOG_LEVEL: "error" })).toEqual({ nodeEnv: "production", logLevel: "error" });
  });

  it("the values of .env.example are accepted", () => {
    expect(loadConfig({ NODE_ENV: "development", LOG_LEVEL: "info" })).toEqual({ nodeEnv: "development", logLevel: "info" });
  });
});

describe("loadConfig: valid values", () => {
  it("accepts every allowed NODE_ENV", () => {
    for (const v of NODE_ENVS) expect(loadConfig({ NODE_ENV: v }).nodeEnv).toBe(v);
  });

  it("accepts every allowed LOG_LEVEL", () => {
    for (const v of LOG_LEVELS) expect(loadConfig({ LOG_LEVEL: v }).logLevel).toBe(v);
  });

  it("ignores variables that are not ours", () => {
    expect(loadConfig({ PATH: "/usr/bin", HOME: "/root", NODE_OPTIONS: "--x", NODE_ENV: "test" })).toEqual({ nodeEnv: "test", logLevel: "info" });
  });

  it("returns a frozen object", () => {
    const cfg = loadConfig({});
    expect(Object.isFrozen(cfg)).toBe(true);
  });
});

describe("loadConfig: wrong values are refused, never repaired", () => {
  const wrong = ["", " ", "Production", "PRODUCTION", " production", "production ", "prod", "staging", "debug", "1", "null", "undefined"];
  for (const v of wrong) {
    it(`NODE_ENV=${JSON.stringify(v)} is refused`, () => {
      expect(failure({ NODE_ENV: v }).issues).toEqual([{ variable: "NODE_ENV", code: "invalid_value" }]);
    });
  }
  const wrongLevels = ["", "INFO", "Info", " info", "info ", "warning", "trace", "verbose", "production", "0"];
  for (const v of wrongLevels) {
    it(`LOG_LEVEL=${JSON.stringify(v)} is refused`, () => {
      expect(failure({ LOG_LEVEL: v }).issues).toEqual([{ variable: "LOG_LEVEL", code: "invalid_value" }]);
    });
  }

  it("a value that is not a string is refused with its own code", () => {
    const bad = { NODE_ENV: 5, LOG_LEVEL: null } as unknown as Record<string, string>;
    expect(failure(bad).issues).toEqual([
      { variable: "NODE_ENV", code: "not_a_string" },
      { variable: "LOG_LEVEL", code: "not_a_string" },
    ]);
  });

  it("reports every bad variable at once, not only the first", () => {
    expect(failure({ NODE_ENV: "x", LOG_LEVEL: "y" }).issues.map((i) => i.variable)).toEqual(["NODE_ENV", "LOG_LEVEL"]);
  });

  it("one good variable next to one bad one still fails", () => {
    expect(failure({ NODE_ENV: "production", LOG_LEVEL: "loud" }).issues).toEqual([{ variable: "LOG_LEVEL", code: "invalid_value" }]);
  });

  it("an inherited value is not configuration", () => {
    const polluted = Object.create({ NODE_ENV: "nonsense", LOG_LEVEL: "nonsense" }) as Record<string, string>;
    expect(loadConfig(polluted)).toEqual({ nodeEnv: "production", logLevel: "info" });
  });
});

describe("loadConfig: an error never carries a value", () => {
  // Values that look like secrets, in places where a mistake could paste one.
  const SECRET_A = "s3cr3t-Value-ONE-9f2c41d7";
  const SECRET_B = "tok_live_TWO_7b1e88a05c33";

  it("the message, name, stack, JSON and issues hold no wrong value", () => {
    const err = failure({ NODE_ENV: SECRET_A, LOG_LEVEL: SECRET_B });
    const everything = [
      err.message,
      err.name,
      err.stack ?? "",
      JSON.stringify(err),
      JSON.stringify(err.issues),
      String(err),
      Object.getOwnPropertyNames(err).map((k) => String((err as unknown as Record<string, unknown>)[k])).join("|"),
    ].join("\n");
    expect(everything).not.toContain(SECRET_A);
    expect(everything).not.toContain(SECRET_B);
    expect(everything).not.toContain("s3cr3t");
    expect(everything).not.toContain("tok_live");
  });

  it("a non-string value is not printed either", () => {
    const err = failure({ NODE_ENV: { secret: SECRET_A } } as unknown as Record<string, string>);
    expect(`${err.message}\n${err.stack ?? ""}\n${JSON.stringify(err)}`).not.toContain(SECRET_A);
  });

  it("the message names the variable and the code only", () => {
    expect(failure({ NODE_ENV: SECRET_A }).message).toBe("invalid configuration: NODE_ENV (invalid_value)");
  });

  it("the issues list cannot be changed after the fact", () => {
    const err = failure({ NODE_ENV: "x" });
    expect(Object.isFrozen(err.issues)).toBe(true);
    expect(Object.isFrozen(err.issues[0])).toBe(true);
  });
});
