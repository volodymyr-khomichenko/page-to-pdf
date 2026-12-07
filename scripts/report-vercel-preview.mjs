import { appendFileSync } from "node:fs";
import { githubJson, previewOrigin, previewOwner, previewProject } from "./staging-project.mjs";
import { verifyPreviewProtection, verifyStaging } from "./verify-staging.mjs";

const { GITHUB_SHA: commit, GITHUB_TOKEN: token, GITHUB_STEP_SUMMARY: summary,
  VERCEL_AUTOMATION_BYPASS_SECRET: bypass } = process.env;
const info = JSON.parse(process.env.VERIFIED_BUILD || "null");
if (!token || commit !== info?.commit) throw new Error("Expected the verified staging checkout and GitHub token");

const dashboardPrefix = `https://vercel.com/${previewOwner}/${previewProject}/`;
let deployment;
for (let i = 0; i < 60; i += 1) {
  const { statuses } = await githubJson(`/commits/${commit}/status`, token);
  const status = statuses.find((entry) =>
    /^vercel\b/i.test(entry.context) && entry.target_url?.startsWith(dashboardPrefix));
  if (status?.state === "success") {
    deployment = status.target_url;
    break;
  }
  if (["failure", "error"].includes(status?.state)) {
    throw new Error(`Vercel Preview failed: ${status.description || "See deployment logs"} (${status.target_url})`);
  }
  await new Promise((resolve) => setTimeout(resolve, 5000));
}
if (!deployment) throw new Error("No successful Preview status arrived from page-to-pdf. Check its Vercel Git integration and build logs.");

await verifyPreviewProtection(previewOrigin);
if (bypass) {
  const live = await verifyStaging(previewOrigin, { bypass });
  if (live.commit !== commit || live.version !== info.version || live.sha256 !== info.sha256) {
    throw new Error("The live Preview ZIP differs from the verified build");
  }
}
const report = [
  `Preview URL: ${previewOrigin}/`,
  `Version: ${info.version}`,
  `Commit: ${commit}`,
  `ZIP SHA-256: ${info.sha256}`,
  `Vercel deployment: ${deployment}`,
  "Passed Chrome checks and ZIP install before publishing. Vercel reported a successful build and the branch URL rejected anonymous access.",
  ...(bypass ? ["Verified the protected live pages and downloaded ZIP with the automation bypass."] : []),
].join("\n") + "\n";
console.log(report);
if (summary) appendFileSync(summary, report);
