import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tests = [
  "scripts/capture-audit.test.mjs",
  "scripts/qa-capture.test.mjs",
  "scripts/share-ai.test.mjs",
  "scripts/document-capture.test.mjs",
  "scripts/inbox-capture.test.mjs",
];
let combined = "";
for (const file of tests) {
  const result = spawnSync(process.execPath, ["--test", file], {
    cwd: root,
    env: { ...process.env, REQUIRE_BROWSER: "1" },
    encoding: "utf8",
  });
  process.stdout.write(result.stdout || "");
  process.stderr.write(result.stderr || "");
  combined += `${result.stdout || ""}\n${result.stderr || ""}`;
  if (result.status !== 0) process.exit(result.status || 1);
}
if (/# skipped [1-9]/.test(combined) || /# todo [1-9]/.test(combined)) {
  console.error("A required browser test was skipped.");
  process.exit(1);
}
const packed = path.join(root, "public", "page-to-pdf.zip");
if (!fs.existsSync(packed)) {
  console.error("public/page-to-pdf.zip is missing. Pack the extension before the release check.");
  process.exit(1);
}
const listing = spawnSync("python3", ["-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print('\\n'.join(z.namelist()))", packed], {
  encoding: "utf8",
});
const names = listing.stdout || "";
if (!names.includes("page-to-pdf/background.js") || !names.includes("page-to-pdf/manifest.json")) {
  console.error("The packed zip does not contain the extension.");
  process.exit(1);
}
const background = spawnSync("python3", ["-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); sys.stdout.write(z.read('page-to-pdf/background.js').decode())", packed], {
  encoding: "utf8",
});
if (!background.stdout.includes("findMarkedScroller") || !background.stdout.includes("assertSameDocument")) {
  console.error("The packed extension is not the fixed capture build.");
  process.exit(1);
}
const idb = spawnSync("python3", ["-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); sys.stdout.write(z.read('page-to-pdf/idb.js').decode())", packed], {
  encoding: "utf8",
});
if (!idb.stdout.includes("withoutPageUrl") || !idb.stdout.includes("shotsToDelete")) {
  console.error("The packed extension still stores or evicts shots the old way.");
  process.exit(1);
}
const landing = fs.readFileSync(path.join(root, "src/components/landing-page.tsx"), "utf8");
if (!landing.includes("page address is not saved") || !landing.includes("Адреса сторінки не зберігається")) {
  console.error("English or Ukrainian privacy copy is missing from the landing page.");
  process.exit(1);
}
console.log("Release check passed.");
