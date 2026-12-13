// Task 3.17. Reads `cargo metadata --format-version 1` from standard input and lists every Rust package of the spike with its
// declared license, as a markdown table. Fails (exit 1) if a package declares no license or a license outside the allowed list.
// Usage: cargo metadata --format-version 1 | node scripts/cargo-licenses.mjs
import { pathToFileURL } from "node:url";

/** Our own crates are not third-party. Everything else must declare a license made only of these parts. */
export const ALLOWED_PARTS = new Set(["MIT", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "BSD-3-Clause", "BSD-2-Clause", "ISC", "Unicode-3.0", "Unicode-DFS-2016", "Zlib", "MPL-2.0", "CC0-1.0", "0BSD", "BSL-1.0", "Unlicense", "OpenSSL"]);

export function partsOf(expression) {
  return String(expression).replace(/[()]/g, " ").split(/\s+(?:OR|AND|\/)\s+|\s+\/\s+/).map((p) => p.trim()).filter(Boolean);
}

export function review(metadata) {
  const rows = [];
  const problems = [];
  const ours = new Set(["sis-cipher-check", "sis-tauri-shell", "sis-windows-app", "sis-windows-db", "sis-windows-keystore"]);
  for (const pkg of metadata.packages ?? []) {
    if (ours.has(pkg.name)) continue;
    const license = typeof pkg.license === "string" && pkg.license.trim() !== "" ? pkg.license.trim() : null;
    rows.push({ name: pkg.name, version: pkg.version, license: license ?? "(none declared)" });
    if (license === null) { problems.push(`${pkg.name} ${pkg.version}: no license declared`); continue; }
    // An expression joined with OR is acceptable when at least one alternative is allowed; AND needs every part allowed.
    const alternatives = license.split(/\s+OR\s+/);
    const ok = alternatives.some((alt) => partsOf(alt.replace(/\//g, " AND ")).every((p) => ALLOWED_PARTS.has(p)));
    if (!ok) problems.push(`${pkg.name} ${pkg.version}: license "${license}" is not in the allowed list`);
  }
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  return { rows, problems };
}

export function toMarkdown({ rows, problems }) {
  const lines = [`Rust packages: ${rows.length}`, "", "| package | version | license |", "|---|---|---|", ...rows.map((r) => `| ${r.name} | ${r.version} | ${r.license} |`)];
  if (problems.length) lines.push("", "PROBLEMS:", ...problems.map((p) => `- ${p}`));
  return lines.join("\n");
}

async function main() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  const result = review(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  process.stdout.write(`${toMarkdown(result)}\n`);
  process.exit(result.problems.length === 0 ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
