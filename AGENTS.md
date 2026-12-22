# MFP repository instructions

## Production deployment

Main is the authoritative production source and the intended normal GitHub Pages publishing branch: **Deploy from a branch → main → /(root)**. Make ordinary approved changes directly on main, and verify the resulting Pages build and deployment. For major or disruptive work, use a separate development branch, test it, and merge it back into main after user approval. Do not silently change the Pages source or introduce a permanent intermediate publishing branch.

The December 9 temporary `pages-with-test` publishing arrangement allowed a simultaneous test website. Keep that branch and its nested `my-financial-project-test/` intact for possible future testing, but do not use it routinely once Pages is restored to main. A repository owner must restore the Pages setting if the connected tools cannot administer it. Until that change is confirmed, the existing published production v473 remains on pages-with-test; check actual deployment source before claiming any newer version is live. If simultaneous test hosting is needed later, agree the temporary deployment arrangement and restoration plan with the user.

After every approved production update, verify the intended version, check the GitHub Actions run associated with the source commit, report its observed status, and provide a versioned production URL. Do not claim a deployment succeeded until verified. Preserve existing release archives and do not force-push branches.

Production: https://william-trout.github.io/my-financial-project-web/
Actions: https://github.com/william-trout/my-financial-project-web/actions
Pages settings: https://github.com/william-trout/my-financial-project-web/settings/pages

## PWA releases

The root app is installable and caches an explicit static snapshot in `sw.js`. For every app release, update its BUILD to match the displayed version and keep ASSETS in sync with all required root/production scripts, style sheets, icons and vendored runtime files. Run `node tests/pwa-cache.test.cjs`. Never add budgets, backups, OneDrive requests or other personal data to the service worker cache. Do not force an update/reload while an older budget session is open; updates activate after old app windows close.
