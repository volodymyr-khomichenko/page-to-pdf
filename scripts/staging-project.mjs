// The Vercel Git integration owns this Preview branch and its generated URL.
export const previewBranch = "staging";
export const previewProject = "page-to-pdf";
export const previewOwner = "volodymyrkhomichenko";
export const previewOrigin = `https://${previewProject}-git-${previewBranch}-${previewOwner}.vercel.app`;
export const verificationCheck = "Verify staging website and ZIP";
export const githubRepository = "volodymyr-khomichenko/page-to-pdf";

const previewTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Kyiv", timeZoneName: "shortOffset",
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
});

export function formatPreviewTimestamp(isoTimestamp) {
  return previewTime.format(new Date(isoTimestamp));
}

export async function githubJson(endpoint, token) {
  const response = await fetch(`https://api.github.com/repos/${githubRepository}${endpoint}`, {
    headers: { accept: "application/vnd.github+json",
      ...(token ? { authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`GitHub verification request failed (HTTP ${response.status})`);
  return response.json();
}

export async function waitForVerifiedCommit(commit, { attempts = 40 } = {}) {
  if (!/^[a-f0-9]{40}$/.test(commit || "")) throw new Error("Missing Vercel source commit");
  for (let i = 0; i < attempts; i += 1) {
    const { check_runs: checks } = await githubJson(`/commits/${commit}/check-runs?filter=latest`);
    const check = checks.find((entry) =>
      entry.name === verificationCheck && entry.app?.slug === "github-actions" && entry.head_sha === commit);
    if (check?.status === "completed") {
      if (check.conclusion === "success") return;
      throw new Error(`GitHub staging verification failed: ${check.details_url}`);
    }
    if (i + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 10000));
  }
  throw new Error("GitHub staging verification did not complete");
}

export async function requireCurrentStagingCommit(commit) {
  const ref = await githubJson(`/git/ref/heads/${previewBranch}`);
  if (ref.object.sha !== commit) throw new Error("A newer staging commit superseded this build");
}
