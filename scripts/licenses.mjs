// Writes src-tauri/THIRD-PARTY-LICENSES.txt: the licence notices of every library inside Novara.
// Rust libraries come from cargo-about; JavaScript libraries from node_modules. Run: npm run licenses
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "src-tauri", "THIRD-PARTY-LICENSES.txt");

// JavaScript: the runtime dependencies in package.json and everything they depend on.
function jsNotices() {
  const seen = new Map();
  const visit = (name) => {
    if (seen.has(name)) return;
    const dir = join(root, "node_modules", name);
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f));
    const text = files.map((f) => readFileSync(join(dir, f), "utf8").trim()).join("\n\n");
    if (!text) throw new Error(`${name} has no licence file`);
    seen.set(name, { version: pkg.version, license: pkg.license ?? "see text", text });
    for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep);
  };
  const top = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  for (const dep of Object.keys(top.dependencies ?? {})) visit(dep);
  return [...seen].map(
    ([name, p]) => `${"=".repeat(80)}\n${name} ${p.version} (${p.license})\n${"=".repeat(80)}\n\n${p.text}\n`,
  );
}

// Rust: cargo-about checks each licence against src-tauri/about.toml and fills in src-tauri/about.hbs.
function rustNotices() {
  return execFileSync("cargo", ["about", "generate", "--fail", "about.hbs"], {
    cwd: join(root, "src-tauri"),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

const header =
  "Novara includes the following libraries. Each is used under the licence shown with it.\n" +
  "Novara itself is free software under the GNU General Public License v3 or later.\n\n";
const text = header + "JAVASCRIPT LIBRARIES\n\n" + jsNotices().join("\n") + "\nRUST LIBRARIES\n" + rustNotices();
writeFileSync(out, text.replace(/\r\n/g, "\n"));
console.log(`Wrote ${out} (${Math.round(text.length / 1024)} KB)${existsSync(out) ? "" : " - missing!"}`);
