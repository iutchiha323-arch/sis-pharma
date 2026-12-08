export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogEntry {
  level: LogLevel;
  message: string;
  time: string;
  context?: Record<string, unknown>;
}

export type LogSink = (entry: LogEntry) => void;

export interface LoggerOptions {
  sink: LogSink;
  minLevel?: LogLevel;
  now?: () => Date;
}

export interface Logger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * مسجّل أحداث مستقل عن المنصة (المخرج يُحقن عبر sink).
 * تحذير: لا تمرر كلمات مرور أو مفاتيح أو بيانات حساسة في context.
 */
export function createLogger(options: LoggerOptions): Logger {
  const min = ORDER[options.minLevel ?? "info"];
  const now = options.now ?? (() => new Date());
  const emit = (level: LogLevel, message: string, context?: Record<string, unknown>): void => {
    if (ORDER[level] < min) return;
    const entry: LogEntry = { level, message, time: now().toISOString() };
    if (context !== undefined) entry.context = context;
    options.sink(entry);
  };
  return {
    debug: (m, c) => emit("debug", m, c),
    info: (m, c) => emit("info", m, c),
    warn: (m, c) => emit("warn", m, c),
    error: (m, c) => emit("error", m, c),
  };
}
