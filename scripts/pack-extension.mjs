import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const repo = fileURLToPath(new URL("../", import.meta.url));

export function packExtension({ root = repo, store = false } = {}) {
  const directory = path.join(root, "extension");
  const read = (file) => readFileSync(path.join(directory, file));
  const manifest = JSON.parse(read("manifest.json"));
  if (!/^\d+(\.\d+){2,3}$/.test(manifest.version) || manifest.version_name !== manifest.version) {
    throw new Error("The release name and Chrome manifest version must match");
  }

  const locales = readdirSync(path.join(directory, "_locales"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  if (manifest.default_locale !== "en" || locales.length !== 1 || locales[0] !== "en") {
    throw new Error("Page to AI packages must contain only the English message catalog");
  }
  const messages = "_locales/en/messages.json";
  if (JSON.parse(read(messages)).appName?.message !== manifest.name) {
    throw new Error(`The product name differs in ${messages}`);
  }
  const runtime = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(js|css|html)$/.test(entry.name))
    .map((entry) => entry.name);
  const fonts = ["roboto-latin-wght-normal.woff2", "roboto-OFL.txt"]
    .map((name) => `fonts/${name}`);
  const serviceIcons = ["openai.svg", "claude.svg", "gemini.svg", "grok.svg", "perplexity.svg", "LICENSE.txt"]
    .map((name) => `icons/ai/${name}`);
  const files = new Set(["manifest.json", ...runtime, messages, ...fonts, ...serviceIcons,
    ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon)]);
  if (!store) files.add("README.txt");
  const prefix = store ? "" : "page-to-pdf/";
  const entries = Object.fromEntries([...files].sort().map((file) => [prefix + file, read(file)]));
  const bytes = Buffer.from(zipSync(entries, { level: 9, mtime: new Date(2000, 0, 1) }));
  const name = `page-to-ai-${manifest.version}${store ? "-cws" : ""}.zip`;
  return { bytes, name, manifest };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const store = args[0] === "--store";
  const directory = path.resolve(args[store ? 1 : 0] || "artifacts");
  const { bytes, name } = packExtension({ store });
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, name), bytes);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(path.join(directory, `${name}.sha256`), `${checksum}  ${name}\n`);
  console.log(`${checksum}  ${path.join(directory, name)}`);
}
