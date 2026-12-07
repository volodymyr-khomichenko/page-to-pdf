import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { packExtension } from "./pack-extension.mjs";
import { stagingOrigin } from "./verify-staging.mjs";

const origin = stagingOrigin(process.env.STAGING_URL);
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const hosted = process.env.VERCEL === "1" && process.env.VERCEL_ENV === "preview";
const commit = hosted ? process.env.VERCEL_GIT_COMMIT_SHA : git("rev-parse", "HEAD");
if (!/^[a-f0-9]{40}$/.test(commit || "")) throw new Error("Missing staging checkout commit");
if (!hosted && git("status", "--porcelain")) throw new Error("Build staging from a clean, committed checkout");
if (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== commit) throw new Error("CI commit differs from checkout");

const date = new Date().toISOString().slice(0, 10);
const env = { ...process.env, VITE_PAGE_TO_AI_STAGING_ORIGIN: origin.origin,
  VITE_PAGE_TO_AI_STAGING_COMMIT: commit, VITE_PAGE_TO_AI_STAGING_DATE: date };
delete env.DATABASE_URL;
const build = spawnSync("npm", ["run", "build"], { env, stdio: "inherit" });
if (build.status !== 0) throw new Error("Staging website build failed");

const { manifest, name, bytes } = packExtension();
const output = path.resolve(".vercel/output");
const site = path.join(output, "static");
const directory = path.join(site, "downloads", commit);
mkdirSync(directory, { recursive: true });
writeFileSync(path.join(directory, name), bytes);
const info = {
  channel: "staging", version: manifest.version, commit, date,
  download: `/downloads/${commit}/${name}`,
  sha256: createHash("sha256").update(bytes).digest("hex"),
};
writeFileSync(path.join(site, "build-info.json"), JSON.stringify(info, null, 2) + "\n");
writeFileSync(path.join(site, "robots.txt"), "User-agent: *\nDisallow: /\n");
const configPath = path.join(output, "config.json");
const config = JSON.parse(readFileSync(configPath, "utf8"));
config.routes.unshift({
  src: "/.*",
  headers: { "x-robots-tag": "noindex, nofollow", "cache-control": "private, no-store" },
  continue: true,
});
writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
console.log(JSON.stringify(info));
