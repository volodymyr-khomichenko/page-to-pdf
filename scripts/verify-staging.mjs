import { createHash } from "node:crypto";
import { formatPreviewTimestamp } from "./staging-project.mjs";

export const productionHost = "page-to-pdf-screenshot.vercel.app";

export function stagingOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".vercel.app") ||
      url.hostname === productionHost || url.href !== url.origin + "/") {
    throw new Error("Expected a non-production HTTPS Vercel Preview origin");
  }
  return url;
}

function requireCheck(ok, message) {
  if (!ok) throw new Error(message);
}

function redirectsToVercelSignIn(response) {
  if (![302, 303, 307, 308].includes(response.status) ||
      !/\bvercel\b/i.test(response.headers.get("server") || "")) return false;

  const location = response.headers.get("location");
  if (!location || !URL.canParse(location)) return false;
  const destination = new URL(location);
  return destination.origin === "https://vercel.com" &&
    ["/sso-api", "/login"].includes(destination.pathname);
}

export async function verifyStaging(value, { bypass, expected } = {}) {
  const origin = new URL(value);
  if (bypass) stagingOrigin(origin);
  const request = (route, authenticated = true) => fetch(new URL(route, origin), {
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
    headers: authenticated && bypass ? { "x-vercel-protection-bypass": bypass } : {},
  });

  const get = async (route) => {
    const response = await request(route);
    requireCheck(response.ok, `Staging request failed for ${route} (HTTP ${response.status})`);
    if (bypass) requireCheck(/\bnoindex\b/i.test(response.headers.get("x-robots-tag") || ""),
      `Missing noindex header on ${route}`);
    return response;
  };

  const info = await (await get("/build-info.json")).json();
  const update = new Date(info.updatedAt);
  requireCheck(info.channel === "staging" &&
    /^[a-f0-9]{40}$/.test(info.commit) && /^\d+(?:\.\d+){2,3}$/.test(info.version) &&
    Number.isFinite(update.getTime()) && update.toISOString() === info.updatedAt && /^[a-f0-9]{64}$/.test(info.sha256),
  "Invalid staging build metadata");
  const name = `page-to-ai-${info.version}.zip`;
  requireCheck(info.download === `/downloads/${info.commit}/${name}`, "Unexpected ZIP URL");
  if (expected) {
    for (const key of Object.keys(expected)) {
      requireCheck(info[key] === expected[key], `Staging metadata differs from build: ${key}`);
    }
  }

  const html = await (await get("/")).text();
  requireCheck(/<html lang="en">/i.test(html) && /<meta[^>]+name="robots"[^>]+noindex/i.test(html),
    "Staging page must be English and disallow indexing");
  const links = html.match(/<a\b[^>]*>/gi) || [];
  requireCheck(links.length === 1 && links[0].includes(`href="${info.download}"`) &&
    links[0].includes(`download="${name}"`) && html.includes("Download latest ZIP</a>"),
  "Staging must show one download link pointing to the ZIP from this commit");
  requireCheck(html.includes(`<p>Version ${info.version}</p>`) &&
    html.includes(`<time datetime="${info.updatedAt}">${formatPreviewTimestamp(info.updatedAt)}</time>`),
  "Staging page version or updated time does not match the build metadata");

  requireCheck(/Disallow:\s*\//.test(await (await get("/robots.txt")).text()), "Staging must disallow crawling");
  const zip = new Uint8Array(await (await get(info.download)).arrayBuffer());
  requireCheck(createHash("sha256").update(zip).digest("hex") === info.sha256, "ZIP checksum mismatch");
  const { strFromU8, unzipSync } = await import("fflate");
  const files = unzipSync(zip);
  const manifest = JSON.parse(strFromU8(files["page-to-pdf/manifest.json"]));
  requireCheck(manifest.version === info.version && manifest.version_name === info.version &&
    manifest.name === "Page to AI — Full Page Screenshot & PDF" && files["page-to-pdf/background.js"],
  "ZIP manifest or extension files are inconsistent");
  const previewIcon = Buffer.from(await (await get("/icon48.png")).arrayBuffer());
  const extensionIcon = files[`page-to-pdf/${manifest.icons?.[48]}`];
  requireCheck(extensionIcon && previewIcon.equals(extensionIcon), "Preview logo differs from the ZIP icon");
  if (bypass) {
    await Promise.all(["/", "/build-info.json", info.download].map(async (route) => {
      const response = await request(route, false);
      requireCheck([401, 403].includes(response.status) || redirectsToVercelSignIn(response),
        `Unauthorized request to ${route} was not rejected`);
      await response.body?.cancel();
    }));
  }
  return info;
}

export async function verifyPreviewProtection(value, { attempts = 6 } = {}) {
  const origin = stagingOrigin(value);
  let observed = "no HTTP response";
  for (let i = 0; i < attempts; i += 1) {
    const response = await fetch(origin, { redirect: "manual", signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (response) {
      const providerError = response.headers.get("x-vercel-error");
      const location = response.headers.get("location");
      const destination = location && URL.canParse(location, origin) ? new URL(location, origin) : null;
      const redirected = destination ? ` redirects to ${destination.origin}${destination.pathname}` : "";
      observed = `HTTP ${response.status}${providerError ? ` (${providerError})` : ""}${redirected}`;
      if (redirectsToVercelSignIn(response)) {
        await response.body?.cancel();
        return;
      }
      const protectedByVercel = [401, 403].includes(response.status) &&
        /\bvercel\b/i.test(response.headers.get("server") || "") &&
        /Authentication Required|Vercel Authentication|Deployment Protection/i.test(await response.text());
      if (protectedByVercel) return;
      if (!response.bodyUsed) await response.body?.cancel();
    }
    if (i + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw new Error(`Enable Vercel Authentication for Preview. Anonymous access was not rejected by Deployment Protection at ${origin.origin} (${observed})`);
}
