import { spawnSync } from "node:child_process";
import { previewBranch, previewOrigin, requireCurrentStagingCommit, waitForVerifiedCommit } from "./staging-project.mjs";
import { stagingOrigin, verifyPreviewProtection } from "./verify-staging.mjs";

const env = { ...process.env };
let command = "npm";
let args = ["run", "build"];
let stagingCommit;

if (env.VERCEL === "1" && !env.VERCEL_GIT_COMMIT_REF && env.VERCEL_ENV !== "production") {
  throw new Error("Enable Vercel System Environment Variables for Git Preview builds");
}

if (env.VERCEL_GIT_COMMIT_REF === previewBranch) {
  if (env.VERCEL_ENV !== "preview" || (env.VERCEL_TARGET_ENV && env.VERCEL_TARGET_ENV !== "preview")) {
    throw new Error(`The ${previewBranch} branch must use Vercel Preview`);
  }
  if (!env.VERCEL_URL || !env.VERCEL_BRANCH_URL || !/^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA || "")) {
    throw new Error("Enable Vercel System Environment Variables for the Preview environment");
  }

  const immutable = stagingOrigin(`https://${env.VERCEL_URL}`);
  const branch = stagingOrigin(`https://${env.VERCEL_BRANCH_URL}`);
  if (branch.origin !== previewOrigin) throw new Error(`Unexpected Vercel branch URL: ${branch.origin}`);

  // Only a protected deployment can publish a staging build. The candidate
  // hostname exists before Vercel makes the build available at the branch URL.
  stagingCommit = env.VERCEL_GIT_COMMIT_SHA;
  await Promise.all([verifyPreviewProtection(immutable), waitForVerifiedCommit(stagingCommit)]);
  await requireCurrentStagingCommit(stagingCommit);
  command = process.execPath;
  args = ["scripts/build-staging.mjs"];
  env.STAGING_URL = branch.origin;
}

const run = spawnSync(command, args, { env, stdio: "inherit" });
if (run.error) throw run.error;
if (run.status === 0 && stagingCommit) await requireCurrentStagingCommit(stagingCommit);
process.exitCode = run.status ?? 1;
