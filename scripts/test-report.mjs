import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const reporter = fileURLToPath(new URL("./json-reporter.mjs", import.meta.url));

/** Drop inherited Node test filters so a parent NODE_OPTIONS or test runner cannot skip the suite. */
export function releaseEnv(base, extra = {}) {
  const env = { ...base, ...extra };
  delete env.NODE_OPTIONS;
  delete env.NODE_TEST_CONTEXT;
  return env;
}

export function summarizeJsonReport(stdout) {
  const events = [];
  for (const line of String(stdout || "").split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      /* not a report event */
    }
  }
  const finished = events.filter((event) => event.type === "test:pass" || event.type === "test:fail");
  const names = finished.map((event) => event.data?.name || "");
  const skipped = finished
    .filter((event) => event.data?.skip)
    .map((event) => event.data?.name || "skipped");
  const failed = finished
    .filter((event) => event.type === "test:fail")
    .map((event) => {
      const name = event.data?.name || "failed";
      const message = event.data?.error ? `: ${event.data.error}` : "";
      return `${name}${message}`;
    });
  const passed = finished.filter((event) => event.type === "test:pass" && !event.data?.skip);
  return { executed: passed.length + failed.length, passed: passed.length, failed, skipped, names };
}

export function assertReleaseReport(summary, requiredNames = []) {
  if (summary.skipped.length) {
    throw new Error(`Skipped required tests: ${summary.skipped.join(", ")}`);
  }
  if (!summary.executed) {
    throw new Error("Release tests executed nothing.");
  }
  if (summary.failed.length) {
    throw new Error(`Failed tests: ${summary.failed.join(", ")}`);
  }
  for (const name of requiredNames) {
    if (!summary.names.some((item) => item.includes(name))) {
      throw new Error(`Required test did not run: ${name}`);
    }
  }
}

export function runTestFile(file, env) {
  if (!fs.existsSync(file)) {
    return { status: 1, stdout: "", stderr: `Missing required test file: ${file}\n`, summary: summarizeJsonReport("") };
  }
  const result = spawnSync(process.execPath, ["--test", `--test-reporter=${reporter}`, file], {
    cwd: env.PAGE_TO_PDF_ROOT || process.cwd(),
    env: releaseEnv(env),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const stdout = result.stdout || "";
  return {
    status: result.status ?? 1,
    stdout,
    stderr: result.stderr || result.error?.message || "",
    summary: summarizeJsonReport(stdout),
  };
}
