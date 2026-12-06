# Permanent development preview

The staging branch feeds one dedicated, access-protected Vercel Preview project. The working site stays at the value of `STAGING_URL` as new builds are verified and promoted. Production continues on its existing project and URL under Product Studio's release QA gate.

The accepted starting point is version **1.0.33** at commit `34f37745329cbeaea431a3ac09f8a1105f67354a`. The staging setup adds distribution and review infrastructure to that baseline. The build keeps the baseline extension version and files.

## Provision the staging project once

1. Create a separate Vercel project for staging and keep it separate from the production project. Leave the staging project disconnected from Git integration and use GitHub Actions for deployments. Choose a permanent `*.vercel.app` alias reserved for manual assignment to this project. Set Vercel Authentication to **All Deployments** and grant project or team access to reviewers. Enable a Protection Bypass for Automation for verification. Set deployment retention to cover the team's rollback window.
2. In GitHub, create a `staging` environment. Restrict deployment branches to `staging`. Set its variables `STAGING_URL` (the exact HTTPS alias), `VERCEL_STAGING_PROJECT_NAME`, `VERCEL_PROJECT_ID`, and `VERCEL_ORG_ID`. Set its secrets `VERCEL_TOKEN` and `VERCEL_AUTOMATION_BYPASS_SECRET`. The token needs Preview deploy and alias access to the staging project. Store it in GitHub rather than in a file or discussion.
3. Push the accepted infrastructure revision to `staging` to run the workflow. The first successful run assigns the alias. Open it as an authorized reviewer and sign in to Vercel. Use the workflow summary for the tested URL, version, commit, date, and ZIP checksum.

## Each verified development iteration

1. Run `npm run typecheck` and the existing development tests in Chrome, then commit and push the work to GitHub.
2. Advance the dedicated `staging` branch to the verified revision with a fast-forward push, such as `git push origin HEAD:staging`. Keep it separate from the production branch.
3. The workflow repeats typecheck and regression tests. It builds the site and packages the extension from the checkout, tests the site in Chrome, and installs its downloaded ZIP. The manifest supplies the website and archive version. The last update date is the commit date in UTC.
4. The workflow deploys an immutable Preview without assigning the stable alias. It checks both languages, the download and manifest, its SHA-256, noindex, and anonymous rejection. It moves the alias only after those checks pass, repeats them at the stable URL, and restores the previous alias if that last check fails.
5. Report the stable URL, version, commit, and workflow results. Retain the immutable deployment URL from the summary for rollback.

A failed build, failed test, or stale staging run exits before alias promotion. Vercel Authentication covers the HTML pages and their downloads. The staging build also disallows crawling in `robots.txt` and returns a noindex header. Both precautions apply to the Preview build independently of the production site.

## Rollback

Use a previous successful run's **Verified deployment** URL while the deployment is retained. From a credentialed terminal, supply the staging settings listed above as environment variables and run `node scripts/deploy-staging.mjs --rollback https://<verified-deployment>.vercel.app`. Do this between staging runs. The command verifies access protection, ownership, metadata, and archive integrity before assigning the stable alias to that immutable build. This restores the matching website and ZIP together.
