# MFP repository instructions

## Production publishing — required after approved main changes

GitHub Pages uses **Deploy from a branch → pages-with-test → /(root)**. Do not change the Pages source to main. Main is the authoritative production source; pages-with-test is the combined published site. The nested `my-financial-project-test/` is an independent test site and must not be changed by a production publish.

A production change is not complete merely because it is committed or merged to main. Unless the user explicitly asks to hold deployment, perform the following as part of the same task:

1. Read the current main and pages-with-test heads and root trees. Verify the intended application version in main/index.html.
2. Copy the production root entries from that exact main commit to pages-with-test, including index.html, css, js, production-integration, releases and release registry when changed. Compare all root entries; retain publishing-only content (particularly my-financial-project-test) and exclude repository-only instructions such as AGENTS.md. Preserve historical releases. Do not reset or force-push the publishing branch.
3. With the GitHub Git Data API, create a tree based on the current publishing tree with the changed production entries (reuse main blob/tree SHAs), create a commit whose parent is the current publishing head, then update the publishing ref with an expected-head check and no force. Equivalent authenticated Git commands are acceptable. If the head changed, re-read and recompute rather than overwriting it.
4. Verify production blob/tree SHAs match the selected main commit and the test subtree SHA is unchanged. Check GitHub Actions for a Pages build/deployment run with the new publishing commit SHA. Report the run URL and its observed status; do not claim the site is live until the deployment succeeds. If possible, verify the served HTML version with a cache-busting query parameter.
5. Provide the user a versioned production URL and the build link. Do not ask the user to change Pages settings to publish an ordinary main update.

GitHub Actions pushes made with the default GITHUB_TOKEN do not trigger branch-source Pages builds (see https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site). Use the authorized GitHub connection or another approved credential that actually triggers a Pages build. Do not silently substitute an unverified workflow or add credentials. The stable-release workflow archives versions; it is not a substitute for the production publish described here.

Production URL: https://william-trout.github.io/my-financial-project-web/
Actions: https://github.com/william-trout/my-financial-project-web/actions
