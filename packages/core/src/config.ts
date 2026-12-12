// Safe configuration (task 2.9.2.1). Pure module: it reads NOTHING from the platform.
// The caller passes the variables in (on the server: process.env; in the app: its own build-time values), so it runs the same everywhere.
// Rules:
//   - A variable that is absent (undefined) gets a safe default. A variable that is present must be valid: there is no silent fallback for a wrong value.
//   - An empty string, different letter case or extra spaces are wrong values, not "absent". `NODE_ENV=` in a .env file is almost always a mistake.
//   - Variables that are not ours are ignored (process.env holds many).
//   - An error NEVER carries a value, not even a wrong one (a typo may be a pasted secret). It names the variable and a stable code only.
// Secrets do not belong here: they live in the secret vault (task 2.9.1). This file holds no secret and logs nothing.
import type { LogLevel } from "./logger.ts";

export const NODE_ENVS = ["development", "test", "production"] as const;
export type NodeEnv = (typeof NODE_ENVS)[number];

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const satisfies readonly LogLevel[];

/** Safe defaults: when nothing is said, behave as production and keep ordinary logging. */
export const CONFIG_DEFAULTS: Readonly<{ NODE_ENV: NodeEnv; LOG_LEVEL: LogLevel }> = Object.freeze({
  NODE_ENV: "production",
  LOG_LEVEL: "info",
});

export interface AppConfig {
  readonly nodeEnv: NodeEnv;
  readonly logLevel: LogLevel;
}

export type ConfigIssueCode = "invalid_value" | "not_a_string";

export interface ConfigIssue {
  /** The variable's NAME (never its value). */
  readonly variable: string;
  readonly code: ConfigIssueCode;
}

export class ConfigError extends Error {
  readonly issues: readonly ConfigIssue[];
  constructor(issues: readonly ConfigIssue[]) {
    // Names and codes only. Never a value.
    super(`invalid configuration: ${issues.map((i) => `${i.variable} (${i.code})`).join(", ")}`);
    this.name = "ConfigError";
    this.issues = Object.freeze(issues.map((i) => Object.freeze({ ...i })));
  }
}

export type ConfigSource = Readonly<Record<string, string | undefined>>;

type Parsed<T> = { ok: true; value: T } | { ok: false; code: ConfigIssueCode };

function readEnum<T extends string>(source: ConfigSource, name: string, allowed: readonly T[], fallback: T): Parsed<T> {
  // Own properties only: an inherited value (prototype pollution) is not configuration.
  if (!Object.prototype.hasOwnProperty.call(source, name)) return { ok: true, value: fallback };
  const raw: unknown = source[name];
  if (raw === undefined) return { ok: true, value: fallback };
  if (typeof raw !== "string") return { ok: false, code: "not_a_string" };
  const match = allowed.find((v) => v === raw);
  return match === undefined ? { ok: false, code: "invalid_value" } : { ok: true, value: match };
}

/**
 * Reads and validates the configuration. Returns a frozen object, or throws ConfigError listing EVERY bad variable at once.
 * `source` is any map of names to strings, for example process.env.
 */
export function loadConfig(source: ConfigSource): AppConfig {
  const issues: ConfigIssue[] = [];
  const nodeEnv = readEnum(source, "NODE_ENV", NODE_ENVS, CONFIG_DEFAULTS.NODE_ENV);
  if (!nodeEnv.ok) issues.push({ variable: "NODE_ENV", code: nodeEnv.code });
  const logLevel = readEnum(source, "LOG_LEVEL", LOG_LEVELS, CONFIG_DEFAULTS.LOG_LEVEL);
  if (!logLevel.ok) issues.push({ variable: "LOG_LEVEL", code: logLevel.code });
  if (!nodeEnv.ok || !logLevel.ok) throw new ConfigError(issues);
  return Object.freeze({ nodeEnv: nodeEnv.value, logLevel: logLevel.value });
}
