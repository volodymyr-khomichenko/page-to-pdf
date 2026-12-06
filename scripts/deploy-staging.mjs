import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { productionHost, stagingOrigin, verifyStaging } from "./verify-staging.mjs";

const settings = process.env;
function required(key) {
  if (!settings[key]) throw new Error(`Missing staging setting: ${key}`);
  return settings[key];
}
const alias = stagingOrigin(required("STAGING_URL"));
const token = required("VERCEL_TOKEN");
const orgId = required("VERCEL_ORG_ID");
const projectId = required("VERCEL_PROJECT_ID");
const bypass = required("VERCEL_AUTOMATION_BYPASS_SECRET");
const rollback = process.argv[2] === "--rollback";
if (process.argv.length !== (rollback ? 4 : 2)) throw new Error("Usage: deploy-staging.mjs [--rollback DEPLOYMENT_URL]");

async function api(endpoint, { method = "GET", body, optional = false } = {}) {
  const url = new URL(endpoint, "https://api.vercel.com");
  if (orgId.startsWith("team_")) url.searchParams.set("teamId", orgId);
  const response = await fetch(url, {
    method,
    signal: AbortSignal.timeout(25_000),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (optional && response.status === 404) return null;
  if (!response.ok) throw new Error(`Vercel ${method} ${url.pathname} failed with HTTP ${response.status}`);
  return response.status === 204 ? null : response.json();
}

const project = await api(`/v9/projects/${projectId}`);
if (project.id !== projectId || project.name !== required("VERCEL_STAGING_PROJECT_NAME") ||
  project.name === "page-to-pdf" || project.link || project.ssoProtection?.deploymentType !== "all") {
  throw new Error("Expected a dedicated staging project without a Git link and with Vercel Authentication set to All Deployments");
}

async function deployment(idOrHost) {
  const record = await api(`/v13/deployments/${encodeURIComponent(idOrHost)}`);
  if (record.projectId !== projectId || (record.target && record.target !== "preview") ||
      record.readyState !== "READY" || record.url === productionHost) {
    throw new Error("Deployment is not ready in the dedicated staging project");
  }
  return record;
}

async function currentAlias() {
  const record = await api(`/v4/aliases/${alias.hostname}`, { optional: true });
  if (!record) return null;
  return { record, deployment: await deployment(record.deployment.id) };
}

function assignAlias(record) {
  return api(`/v2/deployments/${record.id}/aliases`, { method: "POST", body: { alias: alias.hostname } });
}

async function restoreAlias(previous, failedAlias) {
  if (previous) {
    await assignAlias(previous.deployment);
  } else {
    await api(`/v2/aliases/${failedAlias.record.uid}`, { method: "DELETE" });
  }
}

const previous = await currentAlias();
let candidate;
let expected;
if (rollback) {
  candidate = await deployment(stagingOrigin(process.argv[3]).hostname);
} else {
  expected = JSON.parse(readFileSync(".vercel/output/static/build-info.json", "utf8"));
  if (process.env.GITHUB_SHA !== expected.commit || process.env.GITHUB_REF !== "refs/heads/staging") {
    throw new Error("Forward promotion requires a verified staging branch checkout in GitHub Actions");
  }
  // Upload just the prebuilt site. Without a Git checkout or GitHub ref in the
  // Vercel CLI's environment, the candidate does not inherit a branch alias.
  const uploadRoot = mkdtempSync(path.join(os.tmpdir(), "page-to-ai-vercel-"));
  const uploadEnv = Object.fromEntries(Object.entries(settings).filter(([name]) =>
    !name.startsWith("GITHUB_") && !name.startsWith("VERCEL_GIT_") &&
    name !== "VERCEL_AUTOMATION_BYPASS_SECRET"));
  let output;
  try {
    cpSync(".vercel/output", path.join(uploadRoot, ".vercel/output"), { recursive: true });
    writeFileSync(path.join(uploadRoot, ".vercel/project.json"), JSON.stringify({ orgId, projectId }));
    output = execFileSync("npx", [
      "--yes", "vercel@50.35.0", "deploy", "--prebuilt", "--yes", "--token", token,
      "--meta", "pageToAiChannel=staging", "--meta", `pageToAiCommit=${expected.commit}`,
    ], { cwd: uploadRoot, env: uploadEnv, encoding: "utf8", timeout: 300_000,
      stdio: ["ignore", "pipe", "inherit"] }).trim();
  } catch {
    throw new Error("Vercel candidate deployment failed");
  } finally {
    rmSync(uploadRoot, { recursive: true, force: true });
  }
  candidate = await deployment(stagingOrigin(output).hostname);
}
if (candidate.meta?.pageToAiChannel !== "staging") throw new Error("Candidate was not created by the staging workflow");
if (!rollback) {
  const assigned = await currentAlias();
  if (assigned?.deployment.id === candidate.id && assigned.deployment.id !== previous?.deployment.id) {
    await restoreAlias(previous, assigned);
    throw new Error("Vercel updated the stable alias during candidate upload. Its previous state was restored.");
  }
}

const immutable = stagingOrigin(`https://${candidate.url}`);
const verified = await verifyStaging(immutable, { bypass, expected });
if (candidate.meta.pageToAiCommit !== verified.commit) throw new Error("Vercel deployment commit differs from build metadata");

if (!rollback) {
  const head = execFileSync("git", ["ls-remote", "origin", "refs/heads/staging"], { encoding: "utf8" }).split(/\s/)[0];
  if (head !== verified.commit) throw new Error("A newer staging commit superseded this run");
}
const current = await currentAlias();
if (current?.deployment.id !== previous?.deployment.id) throw new Error("Staging alias changed during verification");

await assignAlias(candidate);
try {
  await verifyStaging(alias, { bypass, expected: verified });
} catch (error) {
  const failedAlias = await currentAlias();
  if (failedAlias?.deployment.id !== candidate.id) throw new Error("Stable alias changed after promotion", { cause: error });
  await restoreAlias(previous, failedAlias);
  throw new Error(`Stable alias check failed and its previous state was restored: ${error.message}`);
}

const summary = [
  `Staging URL: ${alias.origin}/`,
  `Version: ${verified.version}`,
  `Commit: ${verified.commit}`,
  `Updated: ${verified.date} (UTC)`,
  `ZIP SHA-256: ${verified.sha256}`,
  `Verified deployment: ${immutable.origin}/`,
  "Verified both landing pages, ZIP integrity, manifest version, access protection, and noindex after promotion.",
].join("\n") + "\n";
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, summary, { flag: "a" });
