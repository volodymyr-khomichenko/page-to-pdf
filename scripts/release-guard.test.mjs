import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { assertReleaseReport, releaseEnv, summarizeJsonReport } from "./test-report.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const check = path.join(root, "scripts/release-check.mjs");

test("an empty report and a skipped report fail", () => {
  assert.throws(() => assertReleaseReport(summarizeJsonReport("")), /executed nothing/);
  assert.throws(() => assertReleaseReport({ executed: 0, failed: [], skipped: [], names: [] }, []), /executed nothing/);
  assert.throws(() => assertReleaseReport({ executed: 1, failed: [], skipped: ["browser"], names: ["browser"] }, ["browser"]), /Skipped/);
});

test("NODE_OPTIONS with an unmatched name pattern still runs the probe", () => {
  const result = spawnSync(process.execPath, [check, "--probe"], {
    cwd: root,
    env: { ...process.env, NODE_OPTIONS: "--test-name-pattern=zzzz-none" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /probe ok/);
});

test("NODE_OPTIONS with a skip-all pattern still runs the probe", () => {
  const result = spawnSync(process.execPath, [check, "--probe"], {
    cwd: root,
    env: { ...process.env, NODE_OPTIONS: "--test-skip-pattern=.*" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /probe ok/);
});

test("a missing test file fails the release command", () => {
  const result = spawnSync(process.execPath, [check, "--missing-file"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /missing-file ok/);
});

test("a skipped required test fails the release command", () => {
  const result = spawnSync(process.execPath, [check, "--skipped"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /skipped ok/);
});

test("missing Chrome fails the release command", () => {
  const result = spawnSync(process.execPath, [check, "--missing-chrome"], {
    cwd: root,
    env: releaseEnv(process.env, { PAGE_TO_PDF_NO_CHROME: "1", CHROME_PATH: "/missing-chrome" }),
    encoding: "utf8",
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /missing-chrome ok/);
});
