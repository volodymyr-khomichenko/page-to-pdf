import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { packExtension } from "./pack-extension.mjs";
import { formatPreviewTimestamp } from "./staging-project.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const hosted = process.env.VERCEL === "1" && process.env.VERCEL_ENV === "preview";
const commit = hosted ? process.env.VERCEL_GIT_COMMIT_SHA : git("rev-parse", "HEAD");
if (!/^[a-f0-9]{40}$/.test(commit || "")) throw new Error("Missing staging checkout commit");
if (!hosted && git("status", "--porcelain")) throw new Error("Build staging from a clean, committed checkout");
if (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== commit) throw new Error("CI commit differs from checkout");

const { manifest, name, bytes } = packExtension();
const info = {
  channel: "staging", version: manifest.version, commit,
  updatedAt: new Date().toISOString(),
  download: `/downloads/${commit}/${name}`,
  sha256: createHash("sha256").update(bytes).digest("hex"),
};

const output = path.resolve(".vercel/output");
const site = path.join(output, "static");
const directory = path.join(site, "downloads", commit);
rmSync(output, { recursive: true, force: true });
mkdirSync(directory, { recursive: true });
writeFileSync(path.join(directory, name), bytes);
copyFileSync("public/brand/icon48.png", path.join(site, "icon48.png"));
for (const asset of ["roboto-latin-wght-normal.woff2", "roboto-OFL.txt"]) {
  copyFileSync(path.join("src/assets/page-to-ai", asset), path.join(site, asset));
}
writeFileSync(path.join(site, "index.html"), `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Page to AI · Development Preview</title>
  <link rel="icon" href="/icon48.png" type="image/png">
  <style>
    @font-face {
      font-family: Roboto; src: url('/roboto-latin-wght-normal.woff2') format('woff2');
      font-weight: 100 900; font-display: swap;
    }
    html { color-scheme: light; }
    body { margin: 0; background: #f4f6fa; color: #111827; font: 1rem/1.5 Roboto, Arial, sans-serif; }
    main { box-sizing: border-box; max-width: 32rem; margin-inline: auto; padding: 2.5rem 1.25rem; }
    header { display: flex; align-items: center; gap: .75rem; }
    header img { flex: none; }
    h1, p { margin: 0; }
    h1 { font-size: 1rem; line-height: 1.25; }
    .product, .release { color: #526071; font-size: .75rem; }
    a {
      display: flex; align-items: center; justify-content: center; min-height: 3rem; margin-top: 1.5rem;
      padding: 0 1rem; border-radius: 3px; background: #2449d8; color: #fff;
      font-weight: 700; text-decoration: none;
    }
    a:focus-visible { outline: 2px solid #2449d8; outline-offset: 3px; }
    .release { margin-top: .5rem; text-align: center; line-height: 1.625; }
    .release p + p { margin-top: .125rem; }
  </style>
</head>
<body>
  <main>
    <header>
      <img src="/icon48.png" alt="" width="36" height="36">
      <div>
        <h1>Page to AI</h1>
        <p class="product">Full Page Screenshot &amp; PDF</p>
      </div>
    </header>
    <a href="${info.download}" download="${name}">Download latest ZIP</a>
    <div class="release">
      <p>Version ${info.version}</p>
      <p>Last updated <time datetime="${info.updatedAt}">${formatPreviewTimestamp(info.updatedAt)}</time></p>
    </div>
  </main>
</body>
</html>
`);
writeFileSync(path.join(site, "build-info.json"), JSON.stringify(info, null, 2) + "\n");
writeFileSync(path.join(site, "robots.txt"), "User-agent: *\nDisallow: /\n");
const config = {
  version: 3,
  routes: [
    {
      src: "/.*",
      headers: { "x-robots-tag": "noindex, nofollow", "cache-control": "private, no-store" },
      continue: true,
    },
    { src: "/", dest: "/index.html" },
    { handle: "filesystem" },
  ],
};
writeFileSync(path.join(output, "config.json"), JSON.stringify(config, null, 2) + "\n");
console.log(JSON.stringify(info));
