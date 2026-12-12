import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_THEME_MODE, THEME_MODES, THEME_MODE_LABELS, THEME_STORAGE_KEY, createThemeSaver, getColors, isDarkMode, loadThemeMode,
  luminance, nextThemeMode, parseThemeMode, saveThemeMode, statusBarStyleFor, type ThemeMode, type ThemeStore,
} from "../src/index.ts";

function fakeStore(initial: Record<string, string> = {}, opts: { failGet?: boolean; failSet?: boolean; dropWrites?: boolean; delay?: (v: string) => number } = {}) {
  const values = new Map(Object.entries(initial));
  const writes: string[] = [];
  const store: ThemeStore = {
    get: async (name) => { if (opts.failGet) throw new Error("cannot read"); return values.get(name); },
    set: async (name, value) => {
      if (opts.failSet) throw new Error("cannot write");
      const wait = opts.delay?.(value) ?? 0;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (!opts.dropWrites) values.set(name, value);
      writes.push(value);
    },
  };
  return { store, values, writes };
}

test("the four modes, White is the default", () => {
  assert.deepEqual([...THEME_MODES], ["day", "night", "black", "white"]);
  assert.equal(DEFAULT_THEME_MODE, "white");
});

test("parse accepts exactly the four names and nothing else", () => {
  for (const m of THEME_MODES) assert.equal(parseThemeMode(m), m);
  for (const bad of ["WHITE", "White", " day", "night ", "", "dark", "light", "__proto__", "constructor", "toString", null, undefined, 1, {}, ["day"]]) {
    assert.equal(parseThemeMode(bad), null, String(bad));
  }
});

test("load: nothing stored gives the default", async () => {
  assert.deepEqual(await loadThemeMode(fakeStore().store), { mode: "white", source: "default" });
  assert.deepEqual(await loadThemeMode(fakeStore({ [THEME_STORAGE_KEY]: "" }).store), { mode: "white", source: "invalid" });
});

test("load: every stored mode comes back", async () => {
  for (const m of THEME_MODES) assert.deepEqual(await loadThemeMode(fakeStore({ [THEME_STORAGE_KEY]: m }).store), { mode: m, source: "stored" });
});

test("load: a damaged value gives the default and is left alone until the person chooses", async () => {
  const f = fakeStore({ [THEME_STORAGE_KEY]: "purple-123" });
  assert.deepEqual(await loadThemeMode(f.store), { mode: "white", source: "invalid" });
  assert.equal(f.values.get(THEME_STORAGE_KEY), "purple-123");
  assert.equal(await saveThemeMode(f.store, "night"), true);
  assert.equal(f.values.get(THEME_STORAGE_KEY), "night");
});

test("load: a store that cannot be read gives the default and never throws", async () => {
  assert.deepEqual(await loadThemeMode(fakeStore({ [THEME_STORAGE_KEY]: "black" }, { failGet: true }).store), { mode: "white", source: "unreadable" });
});

test("save: writes the exact name and reports success", async () => {
  for (const m of THEME_MODES) {
    const f = fakeStore();
    assert.equal(await saveThemeMode(f.store, m), true);
    assert.equal(f.values.get(THEME_STORAGE_KEY), m);
  }
});

test("save: an unknown mode writes nothing", async () => {
  const f = fakeStore();
  assert.equal(await saveThemeMode(f.store, "purple" as ThemeMode), false);
  assert.equal(await saveThemeMode(f.store, undefined as unknown as ThemeMode), false);
  assert.deepEqual(f.writes, []);
});

test("save: a failing write, a lost write and a failing read-back are all reported as false, never thrown", async () => {
  assert.equal(await saveThemeMode(fakeStore({}, { failSet: true }).store, "day"), false);
  assert.equal(await saveThemeMode(fakeStore({}, { dropWrites: true }).store, "day"), false);
  let reads = 0;
  const flaky: ThemeStore = { set: async () => undefined, get: async () => { reads += 1; throw new Error("read-back failed"); } };
  assert.equal(await saveThemeMode(flaky, "day"), false);
  assert.equal(reads, 1);
});

test("the choice survives a restart: a new store over the same values loads what was saved", async () => {
  for (const m of THEME_MODES) {
    const first = fakeStore();
    assert.equal(await saveThemeMode(first.store, m), true);
    const afterRestart = fakeStore(Object.fromEntries(first.values));
    assert.deepEqual(await loadThemeMode(afterRestart.store), { mode: m, source: "stored" });
  }
});

test("saver: saves run in the order of the taps even when an earlier write is slow", async () => {
  const f = fakeStore({}, { delay: (v) => (v === "day" ? 40 : 0) });
  const saver = createThemeSaver(f.store);
  const results = await Promise.all([saver.save("day"), saver.save("night"), saver.save("black")]);
  assert.deepEqual(results, [true, true, true]);
  assert.deepEqual(f.writes, ["day", "night", "black"]);
  assert.equal(f.values.get(THEME_STORAGE_KEY), "black");
});

test("saver: a failed save does not block the next one and each result is its own", async () => {
  const values = new Map<string, string>();
  const store: ThemeStore = {
    get: async (n) => values.get(n),
    set: async (n, v) => { if (v === "night") throw new Error("disk"); values.set(n, v); },
  };
  const saver = createThemeSaver(store);
  const first = saver.save("night");
  const second = saver.save("white");
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.equal(values.get(THEME_STORAGE_KEY), "white");
});

test("next mode cycles through all four and comes back", () => {
  let m: ThemeMode = "day";
  const seen: ThemeMode[] = [];
  for (let i = 0; i < 4; i++) { seen.push(m); m = nextThemeMode(m); }
  assert.deepEqual(seen, ["day", "night", "black", "white"]);
  assert.equal(m, "day");
  assert.equal(nextThemeMode("nonsense"), DEFAULT_THEME_MODE);
  assert.equal(nextThemeMode(null), DEFAULT_THEME_MODE);
});

test("dark modes and status bar icons follow the real canvas luminance", () => {
  assert.deepEqual(THEME_MODES.filter(isDarkMode), ["night", "black"]);
  for (const m of THEME_MODES) {
    const canvasIsLight = luminance(getColors(m).background) > 0.18;
    assert.equal(statusBarStyleFor(m), canvasIsLight ? "dark-content" : "light-content", m);
    assert.equal(isDarkMode(m), !canvasIsLight, m);
  }
});

test("every mode has a distinct Arabic and English name", () => {
  const ar = THEME_MODES.map((m) => THEME_MODE_LABELS[m].ar);
  const en = THEME_MODES.map((m) => THEME_MODE_LABELS[m].en);
  assert.equal(new Set(ar).size, 4);
  assert.equal(new Set(en).size, 4);
  for (const t of ar) assert.match(t, /^[\u0600-\u06FF]+$/);
  for (const t of en) assert.match(t, /^[A-Za-z]+$/);
  assert.deepEqual(Object.keys(THEME_MODE_LABELS).sort(), [...THEME_MODES].sort());
});

test("the storage name is a plain preference name: valid for the device store and not a secret name", () => {
  assert.match(THEME_STORAGE_KEY, /^[A-Za-z0-9._-]+$/);
  assert.doesNotMatch(THEME_STORAGE_KEY, /^(dbkey|auditkey|auditcp)\./);
  assert.notEqual(THEME_STORAGE_KEY, "sis.session");
});
