import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { packExtension } from "./pack-extension.mjs";
import { assertReleaseReport, releaseEnv, runTestFile } from "./test-report.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const required = [
  ["scripts/capture-audit.test.mjs", ["1262×24000 stays native", "2400×7300 stays native", "900×7000 stays native"]],
  ["scripts/qa-capture.test.mjs", ["qa capture"]],
  ["scripts/capture-zoom.test.mjs", ["native rows at browser zoom on DPR 1", "native rows at browser zoom on DPR 2"]],
  ["scripts/capture-modes.test.mjs", ["both Chrome capture modes"]],
  ["scripts/capture-navigation.test.mjs", ["Full Page restores its own document"]],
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
  const manual = packExtension({ root });
  const store = packExtension({ root, store: true });
  const site = path.resolve(root, process.env.PAGE_TO_AI_SITE_OUTPUT || ".vercel/output/static");
  const artifacts = path.resolve(root, process.env.PAGE_TO_AI_RELEASE_ARTIFACTS || "artifacts");
  const manualPath = path.join(site, "downloads", manual.name);
  const legacyPath = path.join(site, "page-to-pdf.zip");
  const storePath = path.join(artifacts, store.name);
  for (const [file, expected] of [[manualPath, manual.bytes], [legacyPath, manual.bytes], [storePath, store.bytes]]) {
    if (!fs.existsSync(file)) fail(`Missing candidate archive ${file}`);
    if (!fs.readFileSync(file).equals(expected)) fail(`Candidate archive differs from the source revision: ${file}`);
  }
  const { manifest } = manual;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ptp-store-"));
  for (const [name, bytes] of Object.entries(unzipSync(store.bytes))) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
  }
  const packedManifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  if (packedManifest.version !== manifest.version) fail(`Store zip is ${packedManifest.version}, source is ${manifest.version}`);
  const permissions = [...(packedManifest.permissions || [])].sort();
  if (permissions.join(",") !== "activeTab,debugger") {
    fail(`Store zip permissions are ${permissions.join(", ") || "empty"}. Expected activeTab for the selected tab and debugger for Full Page.`);
  }
  const shortcut = packedManifest.commands?.["capture-full-page"]?.suggested_key?.default;
  if (shortcut !== "Alt+Shift+Y") fail(`Store zip shortcut is ${shortcut || "missing"}.`);
  if (packedManifest.action?.default_popup !== "popup.html") fail("Store zip is missing the capture selector.");
  const background = fs.readFileSync(path.join(dir, "background.js"), "utf8");
  if (!background.includes("planOutputSize") || background.includes("fitCaptureSize")) {
    fail("Store zip is not the native-resolution capture build.");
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
