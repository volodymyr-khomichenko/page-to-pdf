import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertReleaseReport, releaseEnv, runTestFile } from "./test-report.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const required = [
  ["scripts/capture-audit.test.mjs", ["1262×24000 stays native", "2400×7300 stays native", "900×7000 stays native"]],
  ["scripts/qa-capture.test.mjs", ["qa capture"]],
  ["scripts/result-toolbar.test.mjs", ["result toolbar separates exports"]],
  ["scripts/document-capture.test.mjs", ["document stitch"]],
  ["scripts/inbox-capture.test.mjs", ["each inbox row"]],
  ["scripts/qa-final.test.mjs", ["final qa"]],
  ["scripts/quality-capture.test.mjs", ["1262×24000"]],
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

function extractStoreZip() {
  const packed = path.join(root, "public", "page-to-pdf.zip");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "extension/manifest.json"), "utf8"));
  const store = path.join(root, "public", `page-to-pdf-${manifest.version}-cws.zip`);
  if (!fs.existsSync(store)) fail(`Missing store zip ${store}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ptp-store-"));
  const extracted = spawnSync("python3", ["-c", "import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", store, dir], {
    encoding: "utf8",
  });
  if (extracted.status !== 0) fail(extracted.stderr || "Could not extract the store zip");
  const packedManifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  if (packedManifest.version !== manifest.version) fail(`Store zip is ${packedManifest.version}, source is ${manifest.version}`);
  const permissions = [...(packedManifest.permissions || [])].sort();
  if (permissions.join(",") !== "activeTab,debugger") {
    fail(`Store zip permissions are ${permissions.join(", ") || "empty"}. debugger is required. There is no alarms permission and no debugger-free fallback.`);
  }
  const shortcut = packedManifest.commands?._execute_action?.suggested_key?.default;
  if (shortcut !== "Alt+Shift+Y") fail(`Store zip shortcut is ${shortcut || "missing"}.`);
  const background = fs.readFileSync(path.join(dir, "background.js"), "utf8");
  if (!background.includes("planOutputSize") || background.includes("fitCaptureSize")) {
    fail("Store zip is not the native-resolution capture build.");
  }
  if (!fs.existsSync(packed)) fail("Manual install zip is missing.");
  const landing = fs.readFileSync(path.join(root, "src/components/landing-page.tsx"), "utf8");
  if (!landing.includes(`Version ${manifest.version}.`) || !landing.includes(`Версія ${manifest.version}.`)) {
    fail("Landing pages do not match the extension version.");
  }
  return { dir, version: manifest.version };
}

function chromePath() {
  if (process.env.PAGE_TO_PDF_NO_CHROME === "1") return "/missing-chrome";
  const candidates = [
    process.env.CHROME_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/opt/pw-browsers/chromium-1248/chrome-linux64/chrome",
  ];
  return candidates.find((item) => item && fs.existsSync(item)) || "";
}

const mode = process.argv[2] || "";

if (mode === "--probe") {
  const result = runTestFile(path.join(root, "scripts/capture-audit.test.mjs"), releaseEnv(process.env, { PAGE_TO_PDF_ROOT: root }));
  process.stdout.write(result.stderr);
  try {
    assertReleaseReport(result.summary, ["1262×24000 stays native"]);
  } catch (error) {
    fail(error.message);
  }
  console.log("probe ok");
  process.exit(0);
}

if (mode === "--missing-file") {
  const result = runTestFile(path.join(root, "scripts/does-not-exist.test.mjs"), releaseEnv(process.env));
  if (result.status === 0) fail("A missing test file was treated as success.");
  console.log("missing-file ok");
  process.exit(0);
}

if (mode === "--skipped") {
  const result = runTestFile(path.join(root, "scripts/fixtures/skipped-case.mjs"), releaseEnv(process.env, { PAGE_TO_PDF_ROOT: root }));
  try {
    assertReleaseReport(result.summary, ["required case"]);
    fail("A skipped test was treated as success.");
  } catch (error) {
    if (!/Skipped required tests/i.test(error.message)) fail(error.message);
  }
  console.log("skipped ok");
  process.exit(0);
}

if (mode === "--missing-chrome") {
  const result = runTestFile(path.join(root, "scripts/qa-capture.test.mjs"), releaseEnv(process.env, {
    PAGE_TO_PDF_ROOT: root,
    PAGE_TO_PDF_NO_CHROME: "1",
    REQUIRE_BROWSER: "1",
    CHROME_PATH: "/missing-chrome",
  }));
  if (result.status === 0 && !result.summary.failed.length && !result.summary.skipped.length) {
    fail("Missing Chrome was treated as success.");
  }
  console.log("missing-chrome ok");
  process.exit(0);
}

const extracted = extractStoreZip();
const browser = chromePath();
if (!browser) fail("Chrome is not installed. The release check will not skip browser tests.");
let combined = { executed: 0, passed: 0, failed: [], skipped: [], names: [] };
try {
  for (const [file, names] of required) {
    const result = runTestFile(path.join(root, file), releaseEnv(process.env, {
      PAGE_TO_PDF_ROOT: root,
      PAGE_TO_PDF_EXT: extracted.dir,
      REQUIRE_BROWSER: "1",
      CHROME_PATH: browser,
    }));
    process.stdout.write(result.stderr);
    for (const line of result.stdout.split("\n")) {
      if (line.startsWith("QUALITY ")) console.log(line);
    }
    if (result.status !== 0 && !result.summary.failed.length && !result.summary.executed) {
      fail(result.stderr || `${file} produced no test report`);
    }
    combined = {
      executed: combined.executed + result.summary.executed,
      passed: combined.passed + result.summary.passed,
      failed: combined.failed.concat(result.summary.failed),
      skipped: combined.skipped.concat(result.summary.skipped),
      names: combined.names.concat(result.summary.names),
    };
    try {
      assertReleaseReport(result.summary, names);
    } catch (error) {
      fail(`${file}: ${error.message}`);
    }
  }
} finally {
  fs.rmSync(extracted.dir, { recursive: true, force: true });
}
console.log(`Release check passed for ${extracted.version}. ${combined.passed} tests executed.`);
