# Permanent development preview

The existing **page-to-pdf** Vercel project serves both the current production site and a protected Preview for development. GitHub Actions checks each update to `staging` before advancing `staging-preview`. Vercel's Git integration builds that Preview branch and manages its stable URL. Production stays on its existing branch and URL under Product Studio's release QA gate.

The accepted starting ZIP is version **1.0.33** from commit `34f37745329cbeaea431a3ac09f8a1105f67354a`. The preview uses the manifest in each verified checkout for its displayed version and builds the ZIP from that same checkout.

## Project settings

- Keep `page-to-pdf` linked to `volodymyr-khomichenko/page-to-pdf` on GitHub, with its existing Production branch. Ensure `staging-preview` can build as a Preview.
- Keep Vercel Authentication enabled for Preview and enable automatic exposure of Vercel System Environment Variables. The Preview build checks its deployment type and anonymous access before publishing. Reviewers open the Preview URL as authorized Vercel users.
- GitHub Actions uses its own repository token to fast-forward `staging-preview`. If repository rules restrict that branch, allow the staging workflow to advance it. The workflow uses Vercel's Git integration in place of Vercel deployment tokens or manually managed aliases.
- Optionally add the existing project's `VERCEL_AUTOMATION_BYPASS_SECRET` as a GitHub Actions secret to test the protected live HTML and ZIP automatically. Keep it out of URLs and logs.

## Each verified iteration

1. Run typecheck and the Chrome development tests. Commit and push the verified source.
2. Advance `staging` with a fast-forward push such as `git push origin HEAD:staging`. The workflow repeats the tests, builds the Preview, checks the localized site and archive, and installs the ZIP in Chrome.
3. If the build and tests pass, the workflow advances `staging-preview` to the same commit. Vercel independently builds the website and ZIP from that checkout. The date shown is the UTC build date. Its branch URL moves after Vercel completes a successful Preview build.
4. Use the workflow summary for the verified Preview URL, version, commit, ZIP checksum and Vercel deployment. The automatic checks require a successful Vercel status and rejection of anonymous access. The Preview also disallows indexing.

A failed GitHub check leaves the Preview branch alone. A failed Vercel build leaves the last successful Preview available. For a rollback, restore the previous approved source on `staging` with a new commit and let the same workflow verify it. Previous Vercel deployment URLs remain available under the project's retention settings.

For local review, set `STAGING_URL` to the project's Preview origin and run `node scripts/build-staging.mjs` from a clean checkout. See [the staging project constants](../scripts/staging-project.mjs) for the expected Vercel branch URL.
