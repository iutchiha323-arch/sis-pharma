// Task 3.17. Writes a small solid-color .ico (32x32, 32-bit) so the Tauri spike can build on Windows without a binary file in git.
// Usage: node scripts/make-spike-icon.mjs <out.ico>
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

export function buildIco(size = 32) {
  if (!Number.isInteger(size) || size < 16 || size > 256) throw new RangeError("size must be an integer from 16 to 256");
  const pixels = size * size * 4;
  const maskRow = Math.ceil(size / 32) * 4;
  const mask = maskRow * size;
  const imageBytes = 40 + pixels + mask;
  const out = Buffer.alloc(6 + 16 + imageBytes);
  out.writeUInt16LE(0, 0); // reserved
  out.writeUInt16LE(1, 2); // type: icon
  out.writeUInt16LE(1, 4); // one image
  out[6] = size === 256 ? 0 : size; // width
  out[7] = size === 256 ? 0 : size; // height
  out.writeUInt16LE(1, 10); // planes
  out.writeUInt16LE(32, 12); // bits per pixel
  out.writeUInt32LE(imageBytes, 14);
  out.writeUInt32LE(22, 18); // offset of the image
  const h = 22;
  out.writeUInt32LE(40, h);
  out.writeInt32LE(size, h + 4);
  out.writeInt32LE(size * 2, h + 8); // the height counts the color rows and the mask rows
  out.writeUInt16LE(1, h + 12);
  out.writeUInt16LE(32, h + 14);
  out.writeUInt32LE(pixels + mask, h + 20);
  for (let i = 0; i < size * size; i++) { // BGRA, deep teal, fully opaque
    const o = h + 40 + i * 4;
    out[o] = 0x6e; out[o + 1] = 0x7a; out[o + 2] = 0x0f; out[o + 3] = 0xff;
  }
  return out;
}

function main() {
  const target = process.argv[2];
  if (!target) { process.stderr.write("usage: node scripts/make-spike-icon.mjs <out.ico>\n"); process.exit(2); }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, buildIco());
  process.stdout.write(`wrote ${target}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
