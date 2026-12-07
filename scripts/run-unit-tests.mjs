import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function filesUnder(dir, suffix) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full, suffix));
    else if (entry.name.endsWith(suffix)) out.push(full);
  }
  return out;
}

const js = filesUnder(path.join(root, "scripts"), ".test.mjs").filter((file) => !file.includes(`${path.sep}fixtures${path.sep}`));
const ts = [
  "src/lib/app-data/app-data.test.ts",
  "src/lib/app-data/readiness-schedule.test.ts",
  "src/lib/auth/gate-identity.test.ts",
  "src/lib/auth/sign-in-gate.test.ts",
  "src/lib/preview-path-prefix.test.ts",
].map((file) => path.join(root, file));
if (!js.length) {
  console.error("No unit tests were discovered.");
  process.exit(1);
}
const concurrency = process.env.PAGE_TO_PDF_TEST_CONCURRENCY;
if (concurrency && !/^[1-9]\d*$/.test(concurrency)) {
  throw new Error("PAGE_TO_PDF_TEST_CONCURRENCY must be a positive integer");
}
const options = concurrency ? [`--test-concurrency=${concurrency}`] : [];
const jsResult = spawnSync(process.execPath, ["--test", ...options, ...js], { cwd: root, stdio: "inherit" });
if (jsResult.status !== 0) process.exit(jsResult.status || 1);
const tsResult = spawnSync(process.execPath, ["--experimental-strip-types", "--test", ...ts], { cwd: root, stdio: "inherit" });
process.exit(tsResult.status || 0);
