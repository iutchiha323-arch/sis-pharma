import { describe, expect, it } from "vitest";
import { createHmacSigner, hexToBytes, hmacSha256Hex, HmacError } from "../src/hmac.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const bytes = (value: number, length: number) => new Uint8Array(length).fill(value);

describe("hmacSha256Hex: RFC 4231 test vectors", () => {
  it("case 1", () => {
    expect(hmacSha256Hex(bytes(0x0b, 20), enc("Hi There")))
      .toBe("b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
  });
  it("case 2 (short key)", () => {
    expect(hmacSha256Hex(enc("Jefe"), enc("what do ya want for nothing?")))
      .toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
  });
  it("case 3", () => {
    expect(hmacSha256Hex(bytes(0xaa, 20), bytes(0xdd, 50)))
      .toBe("773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe");
  });
  it("case 4", () => {
    expect(hmacSha256Hex(hexToBytes("0102030405060708090a0b0c0d0e0f10111213141516171819"), bytes(0xcd, 50)))
      .toBe("82558a389a443c0ea4cc819899f2083a85f0faa3e578f8077a2e3ff46729665b");
  });
  it("case 6 (key longer than the block size)", () => {
    expect(hmacSha256Hex(bytes(0xaa, 131), enc("Test Using Larger Than Block-Size Key - Hash Key First")))
      .toBe("60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");
  });
  it("case 7 (long key and long message)", () => {
    expect(hmacSha256Hex(
      bytes(0xaa, 131),
      enc("This is a test using a larger than block-size key and a larger than block-size data. The key needs to be hashed before being used by the HMAC algorithm."),
    )).toBe("9b09ffa71b942fcb27635fbcd5b0e944bfdc63644f0713938a7f51535c3a35e2");
  });
});

describe("createHmacSigner", () => {
  const key = "0123456789abcdef".repeat(4);

  it("signs text as UTF-8, deterministically, as 64 lowercase hex characters", () => {
    const sign = createHmacSigner(key);
    const a = sign("صرف دواء");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(sign("صرف دواء")).toBe(a);
    expect(a).toBe(hmacSha256Hex(hexToBytes(key), enc("صرف دواء")));
  });

  it("a different message or a different key gives a different signature", () => {
    const sign = createHmacSigner(key);
    expect(sign("a")).not.toBe(sign("b"));
    expect(createHmacSigner("f".repeat(64))("a")).not.toBe(sign("a"));
  });

  it("refuses a bad key without echoing it", () => {
    for (const bad of ["", "abc", "0".repeat(64), "A".repeat(64), "g".repeat(64), "a".repeat(63), "a".repeat(66)]) {
      let message = "";
      try { createHmacSigner(bad); } catch (e) { expect(e).toBeInstanceOf(HmacError); message = (e as Error).message; }
      expect(message).not.toBe("");
      if (bad.length > 8) expect(message).not.toContain(bad);
    }
  });
});

describe("hexToBytes", () => {
  it("converts and refuses malformed input", () => {
    expect(Array.from(hexToBytes("00ff10"))).toEqual([0, 255, 16]);
    expect(Array.from(hexToBytes(""))).toEqual([]);
    for (const bad of ["abc", "zz", "AA", "0x00"]) expect(() => hexToBytes(bad)).toThrow(HmacError);
  });
});
