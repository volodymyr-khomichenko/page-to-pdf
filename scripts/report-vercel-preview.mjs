import { appendFileSync, readFileSync } from "node:fs";
import { previewOrigin, previewOwner, previewProject } from "./staging-project.mjs";
import { verifyPreviewProtection, verifyStaging } from "./verify-staging.mjs";

const { GITHUB_SHA: commit, GITHUB_TOKEN: token, GITHUB_STEP_SUMMARY: summary,
  VERCEL_AUTOMATION_BYPASS_SECRET: bypass } = process.env;
const info = JSON.parse(readFileSync(".vercel/output/static/build-info.json", "utf8"));
if (!token || commit !== info.commit) throw new Error("Expected the verified staging checkout and GitHub token");

const dashboardPrefix = `https://vercel.com/${previewOwner}/${previewProject}/`;
let deployment;
for (let i = 0; i < 60; i += 1) {
  const response = await fetch(`https://api.github.com/repos/volodymyr-khomichenko/page-to-pdf/commits/${commit}/status`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Unable to read Vercel's GitHub status (HTTP ${response.status})`);
  const status = (await response.json()).statuses.find((entry) =>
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
  const { date, ...expected } = info;
  await verifyStaging(previewOrigin, { bypass, expected });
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
