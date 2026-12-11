"""Checks the argon2kt AAR and records the library decision (task 2.6.1)."""
import hashlib, io, re, struct, sys, zipfile
from pathlib import Path

tmp, version = Path(sys.argv[1]), sys.argv[2]
aar = (tmp / f"argon2kt-{version}.aar").read_bytes()
pom = (tmp / f"argon2kt-{version}.pom").read_text(encoding="utf-8")
sha1 = (tmp / f"argon2kt-{version}.aar.sha1").read_text().split()[0].lower()

def alignments(elf):
    if elf[:4] != b"\x7fELF" or elf[5] != 1:
        return []
    wide = elf[4] == 2
    off = struct.unpack_from("<Q" if wide else "<I", elf, 0x20 if wide else 0x1C)[0]
    size, num = struct.unpack_from("<HH", elf, 0x36 if wide else 0x2A)
    out = []
    for i in range(num):
        p = off + i * size
        if struct.unpack_from("<I", elf, p)[0] == 1:  # PT_LOAD
            out.append(struct.unpack_from("<Q" if wide else "<I", elf, p + (0x30 if wide else 0x1C))[0])
    return out

z = zipfile.ZipFile(io.BytesIO(aar))
libs = [n for n in z.namelist() if n.startswith("jni/") and n.endswith(".so")]
abis = {n.split("/")[1] for n in libs}
manifest = z.read("AndroidManifest.xml").decode("utf-8", "ignore")
found = re.search(r'minSdkVersion="(\d+)"', manifest)

checks = {
    "checksum matches Maven Central": hashlib.sha1(aar).hexdigest() == sha1,
    "MIT license declared in POM": "MIT License" in pom,
    "arm64-v8a and armeabi-v7a included": {"arm64-v8a", "armeabi-v7a"} <= abis,
    "no OpenSSL inside (no clash with SQLCipher)": not any(
        n.rsplit("/", 1)[-1].startswith(("libcrypto", "libssl")) for n in libs),
    "64-bit libraries support 16 KB pages": all(
        (a := alignments(z.read(n))) and min(a) >= 0x4000
        for n in libs if n.split("/")[1] in ("arm64-v8a", "x86_64")),
}
for name, ok in checks.items():
    print(("  PASS  " if ok else "  FAIL  ") + name)
min_sdk = found.group(1) if found else "not declared"
print("  INFO  minSdkVersion:", min_sdk)
if not all(checks.values()):
    sys.exit(1)

doc = f"""# Argon2id library (task 2.6.1)

## Decision
`com.lambdapioneer.argon2kt:argon2kt:{version}` (MIT), wrapped by a local Expo module
that is written in task 2.6.3.

## Verified automatically (`scripts/verify-argon2-lib.py`)
""" + "".join(f"- {name}\n" for name in checks) + f"""- minSdkVersion: {min_sdk}
- SHA-256 of the AAR: `{hashlib.sha256(aar).hexdigest()}`

## Rejected options
- `react-native-quick-crypto`: bundles OpenSSL; a `libcrypto.so` clash with SQLCipher
  on Android has been reported.
- Pure JavaScript Argon2id: too slow on Hermes for a login screen.
- Young single-purpose npm wrappers: little usage history for a security dependency.

## Not verified yet
- Android build and execution on a real device (tasks 2.6.3 and 3.6).
- Web and Windows implementations (stage 3).
- Hashing parameters (chosen in task 2.6.2 and measured on a device).
"""
Path("docs/security/ARGON2ID-LIBRARY.md").write_text(doc, encoding="utf-8")
print("  wrote docs/security/ARGON2ID-LIBRARY.md")
