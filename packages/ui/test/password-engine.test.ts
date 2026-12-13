// Task 3.18.4.3: which kind of Argon2id engine each platform uses. Windows uses the web's WebAssembly engine, not a native one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { APP_PLATFORMS, capabilitiesOf, passwordEngineOf, platformFromOs } from "../src/index.ts";

test("android uses the native module; web and windows use WebAssembly; an unknown system has none", () => {
  assert.equal(passwordEngineOf("android"), "native_module");
  assert.equal(passwordEngineOf("web"), "webassembly");
  assert.equal(passwordEngineOf("windows"), "webassembly");
  assert.equal(passwordEngineOf(null), "none");
});

test("every platform has an answer, and only android is native", () => {
  for (const platform of APP_PLATFORMS) {
    const kind = passwordEngineOf(platform);
    assert.notEqual(kind, "none", platform);
    assert.equal(kind === "native_module", platform === "android", platform);
  }
});

test("the capability table agrees: WebAssembly is not native hashing, so windows and web keep nativePasswordHashing false", () => {
  assert.equal(capabilitiesOf("android").nativePasswordHashing, true);
  assert.equal(capabilitiesOf("windows").nativePasswordHashing, false);
  assert.equal(capabilitiesOf("web").nativePasswordHashing, false);
});

test("a web page inside the Windows app gets the WebAssembly engine, and the same page outside it too", () => {
  assert.equal(passwordEngineOf(platformFromOs("web", true)), "webassembly");
  assert.equal(passwordEngineOf(platformFromOs("web", false)), "webassembly");
  assert.equal(passwordEngineOf(platformFromOs("ios", true)), "none");
});
