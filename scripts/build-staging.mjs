import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { packExtension } from "./pack-extension.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const hosted = process.env.VERCEL === "1" && process.env.VERCEL_ENV === "preview";
const commit = hosted ? process.env.VERCEL_GIT_COMMIT_SHA : git("rev-parse", "HEAD");
if (!/^[a-f0-9]{40}$/.test(commit || "")) throw new Error("Missing staging checkout commit");
if (!hosted && git("status", "--porcelain")) throw new Error("Build staging from a clean, committed checkout");
if (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== commit) throw new Error("CI commit differs from checkout");

const { manifest, name, bytes } = packExtension();
const info = {
  channel: "staging", version: manifest.version, commit,
  date: new Date().toISOString().slice(0, 10),
  download: `/downloads/${commit}/${name}`,
  sha256: createHash("sha256").update(bytes).digest("hex"),
};

const output = path.resolve(".vercel/output");
const site = path.join(output, "static");
const directory = path.join(site, "downloads", commit);
rmSync(output, { recursive: true, force: true });
mkdirSync(directory, { recursive: true });
writeFileSync(path.join(directory, name), bytes);
writeFileSync(path.join(site, "index.html"), `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Page to AI · Development Preview</title>
  <style>
    body { margin: 0; background: #fff; font: 1rem Roboto, Arial, sans-serif; }
    main { box-sizing: border-box; min-height: 100vh; padding: 1rem; display: grid; place-items: center; }
    a {
      display: inline-flex; align-items: center; justify-content: center; min-height: 44px;
      padding: 0 1rem; border-radius: 3px; background: #2449d8; color: #fff;
      font-weight: 700; text-decoration: none;
    }
    a:focus-visible { outline: 2px solid #2449d8; outline-offset: 3px; }
  </style>
</head>
<body>
  <main><a href="${info.download}" download="${name}">Download latest ZIP</a></main>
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
