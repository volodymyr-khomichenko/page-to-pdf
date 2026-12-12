import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { requireCurrentStagingCommit, verificationCheck, waitForVerifiedCommit } from "./staging-project.mjs";
import { packExtension } from "./pack-extension.mjs";
import { stagingOrigin, verifyPreviewProtection, verifyStaging } from "./verify-staging.mjs";

const origin = "https://fixture-staging.vercel.app";
const archive = packExtension();
const icon = readFileSync(new URL("../public/brand/icon48.png", import.meta.url));
const commit = "1".repeat(40);
const info = {
  channel: "staging",
  version: archive.manifest.version,
  commit,
  updatedAt: "2026-12-06T22:07:15.000Z",
  sha256: createHash("sha256").update(archive.bytes).digest("hex"),
  download: `/downloads/${commit}/${archive.name}`,
};

function mockPreview(t, options = {}) {
  t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(url.origin, origin);
    const authenticated = request.headers["x-vercel-protection-bypass"] === "test";
    if (!authenticated && options.publicPath !== url.pathname) return new Response(null, { status: 401 });

    const headers = { "x-robots-tag": "noindex, nofollow" };
    const response = (body) => new Response(body, { headers });
    if (url.pathname === "/build-info.json") return response(JSON.stringify(info));
    if (url.pathname === "/robots.txt") return response("User-agent: *\nDisallow: /\n");
    if (url.pathname === "/icon48.png") return response(options.wrongIcon ? "wrong logo" : icon);
    if (url.pathname === info.download) return response(options.badArchive ? "wrong ZIP" : archive.bytes);
    if (options.indexablePath === url.pathname) delete headers["x-robots-tag"];
    const target = options.wrongDownload ? `/downloads/${"2".repeat(40)}/${archive.name}` : info.download;
    const extraLink = options.extraLink ? '<a href="/uk">Ukrainian</a>' : "";
    const version = options.wrongVersion ? "0.0.0" : info.version;
    const time = options.wrongTime ? "6 Dec 2026, 22:07 GMT" : "7 Dec 2026, 00:07 GMT+2";
    return response(`<html lang="en"><meta name="robots" content="noindex">
      <a href="${target}" download="${archive.name}">Download latest ZIP</a>${extraLink}
      <p>Version ${version}</p><p>Last updated <time datetime="${info.updatedAt}">${time}</time></p></html>`);
  });
}

test("staging accepts the matching protected preview and ZIP", async (t) => {
  mockPreview(t);
  assert.deepEqual(await verifyStaging(origin, { bypass: "test", expected: info }), info);
});

test("staging rejects an anonymously accessible download", async (t) => {
  mockPreview(t, { publicPath: info.download });
  await assert.rejects(verifyStaging(origin, { bypass: "test" }), /Unauthorized request/);
});

test("staging rejects a mismatched ZIP checksum", async (t) => {
  mockPreview(t, { badArchive: true });
  await assert.rejects(verifyStaging(origin, { bypass: "test" }), /ZIP checksum mismatch/);
});

test("staging rejects a logo that differs from the packaged icon", async (t) => {
  mockPreview(t, { wrongIcon: true });
  await assert.rejects(verifyStaging(origin, { bypass: "test" }), /Preview logo differs from the ZIP icon/);
});

test("staging rejects a missing noindex header and a ZIP link from a different commit", async (t) => {
  mockPreview(t, { indexablePath: "/" });
  await assert.rejects(verifyStaging(origin, { bypass: "test" }), /Missing noindex header/);
  t.mock.restoreAll();
  mockPreview(t, { wrongDownload: true });
  await assert.rejects(verifyStaging(origin, { bypass: "test" }), /one download link pointing to the ZIP from this commit/);
});

test("staging rejects additional page links", async (t) => {
  mockPreview(t, { extraLink: true });
  await assert.rejects(verifyStaging(origin, { bypass: "test" }), /one download link/);
});

test("staging rejects a version or displayed timestamp that differs from the build", async (t) => {
  mockPreview(t, { wrongVersion: true });
  await assert.rejects(verifyStaging(origin, { bypass: "test" }), /version or updated time/);
  t.mock.restoreAll();
  mockPreview(t, { wrongTime: true });
  await assert.rejects(verifyStaging(origin, { bypass: "test" }), /version or updated time/);
});

test("staging will not target production or other hosts", () => {
  for (const url of ["https://page-to-pdf-screenshot.vercel.app", "http://staging.vercel.app",
    "https://staging.vercel.app/path", "https://other.example"]) {
    assert.throws(() => stagingOrigin(url), /non-production HTTPS Vercel Preview origin/);
  }
});

test("native Preview protection requires a Vercel login challenge", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    new Response("<title>Authentication Required</title>", { status: 401, headers: { server: "Vercel" } }));
  await verifyPreviewProtection(origin, { attempts: 1 });

  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () =>
    new Response(null, { status: 302, headers: { server: "Vercel", location: "https://vercel.com/sso-api?url=example" } }));
  await verifyPreviewProtection(origin, { attempts: 1 });

  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () =>
    new Response(null, { status: 302, headers: { server: "Vercel", location: "https://vercel.com/docs" } }));
  await assert.rejects(verifyPreviewProtection(origin, { attempts: 1 }), /Enable Vercel Authentication for Preview/);

  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () =>
    new Response("Vercel error", { status: 403, headers: { server: "Vercel" } }));
  await assert.rejects(verifyPreviewProtection(origin, { attempts: 1 }), /Enable Vercel Authentication for Preview/);

  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () => new Response("Public", { status: 200 }));
  await assert.rejects(verifyPreviewProtection(origin, { attempts: 1 }), /Enable Vercel Authentication for Preview/);
});

test("Vercel builds only a staging commit with its own successful GitHub Actions check", async (t) => {
  let conclusion = "success";
  let latest = commit;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/git/ref/heads/staging")) return Response.json({ object: { sha: latest } });
    assert.match(url, new RegExp(`/commits/${commit}/check-runs`));
    return Response.json({ check_runs: [{
      name: verificationCheck, status: "completed", conclusion, head_sha: commit, app: { slug: "github-actions" },
    }] });
  });
  await waitForVerifiedCommit(commit, { attempts: 1 });
  await requireCurrentStagingCommit(commit);
  conclusion = "failure";
  await assert.rejects(waitForVerifiedCommit(commit, { attempts: 1 }), /verification failed/);
  latest = "2".repeat(40);
  await assert.rejects(requireCurrentStagingCommit(commit), /newer staging commit/);
});
