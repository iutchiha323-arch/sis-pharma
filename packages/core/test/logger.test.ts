import { describe, expect, it } from "vitest";
import { createLogger, type LogEntry } from "../src/logger.js";

const fixed = () => new Date("2026-12-08T10:00:00.000Z");

describe("createLogger", () => {
  it("يتجاهل المستويات الأقل من الحد الأدنى", () => {
    const out: LogEntry[] = [];
    const log = createLogger({ sink: (e) => out.push(e), minLevel: "warn", now: fixed });
    log.debug("d");
    log.info("i");
    log.warn("w");
    log.error("e");
    expect(out.map((e) => e.level)).toEqual(["warn", "error"]);
  });

  it("يسجل الوقت والسياق", () => {
    const out: LogEntry[] = [];
    const log = createLogger({ sink: (e) => out.push(e), now: fixed });
    log.info("hello", { id: 1 });
    expect(out).toEqual([
      { level: "info", message: "hello", time: "2026-12-08T10:00:00.000Z", context: { id: 1 } },
    ]);
  });

  it("لا يضيف context عند غيابه", () => {
    const out: LogEntry[] = [];
    createLogger({ sink: (e) => out.push(e), now: fixed }).info("x");
    expect("context" in out[0]!).toBe(false);
  });
});
