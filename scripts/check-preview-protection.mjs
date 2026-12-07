import { previewOrigin, previewOwner, previewProject } from "./staging-project.mjs";
import { verifyPreviewProtection } from "./verify-staging.mjs";

// On the first staging deploy, the new branch URL may not exist. These
// retained Preview branches are from the same project and Git integration.
const referenceBranches = ["feat-page-to-ai-production", "feat-result-zoom"];
const urls = [previewOrigin, ...referenceBranches.map((branch) =>
  `https://${previewProject}-git-${branch}-${previewOwner}.vercel.app`)];
try {
  const verified = await Promise.any(urls.map(async (url) => {
    await verifyPreviewProtection(url, { attempts: 1 });
    return url;
  }));
  console.log(`Vercel Authentication confirmed on ${verified}`);
} catch {
  throw new Error(`No existing protected Preview responded in ${previewProject}. Confirm Preview Authentication and the retained branch URLs in Vercel.`);
}
