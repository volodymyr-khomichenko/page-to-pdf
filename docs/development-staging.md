# Permanent development preview

The existing **page-to-pdf** Vercel project serves the production site and a protected Preview of the `staging` branch. Vercel's Git integration manages the branch URL. Vercel waits for GitHub to verify the same source commit before publishing its build. Production stays on its existing branch and URL under Product Studio's release QA gate.

The accepted starting ZIP is version **1.0.33** from commit `34f37745329cbeaea431a3ac09f8a1105f67354a`. Each Preview displays the checkout's manifest version and serves a ZIP built from the same checkout. The download path includes the commit, so an older page cannot silently download a newer build.

## Project settings

- Keep `page-to-pdf` linked to `volodymyr-khomichenko/page-to-pdf` and keep its Production branch as configured. Enable Git Preview deployments for `staging`.
- Keep Vercel Authentication enabled for Preview and enable automatic exposure of Vercel System Environment Variables. GitHub verifies the authentication challenge on an existing Preview, and Vercel requires the successful result before publishing a staging build. The build rejects non-Preview targets.
- Authorized reviewers sign in to Vercel to open the branch URL.
- Optionally add the project's `VERCEL_AUTOMATION_BYPASS_SECRET` as a GitHub Actions secret to verify the live protected HTML and ZIP automatically. The deployment itself uses the existing Git integration and requires no deployment token, manually assigned alias, or GitHub environment settings.

## Each verified iteration

1. Run typecheck and the Chrome development tests. Commit and push the verified source.
2. Advance `staging` with a fast-forward push such as `git push origin HEAD:staging`. GitHub repeats the tests, verifies the localized staging site and archive, and installs the ZIP in Chrome.
3. Vercel waits for the **Verify staging website and ZIP** check for that commit. It builds the staging pages and ZIP in one build and publishes the Preview only if the commit is still current. The update date shown is the UTC build date.
4. Use the workflow summary for the branch URL, version, commit, ZIP checksum, and Vercel deployment. This check requires a successful Vercel status and rejection of anonymous access. The Preview also disallows indexing.

A failed verification or Vercel build leaves the last successful Preview available. To roll back, restore the approved source with a new commit on `staging` and let the same workflow verify it. Previous Vercel deployment URLs remain available under the project's retention settings.

For local review, set `STAGING_URL` to the expected branch origin in [the staging constants](../scripts/staging-project.mjs) and run `node scripts/build-staging.mjs` from a clean checkout.
