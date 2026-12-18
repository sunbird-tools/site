<p align="center"><img src=".github/logo.png" alt="sunbird" width="172"></p>

# sunbird.tools

The site for [sunbird](https://github.com/sunbird-tools/sunbird). It patches Discord's Phoenix
client in the browser and serves the files that installed builds check for updates.

## Publishing

Submit site changes to [Gerrit](https://review.sunbird.tools/q/project:sunbird-tools/site).
[Sync site from Gerrit](https://github.com/sunbird-tools/site/actions/workflows/sync-gerrit.yml)
checks every 10 minutes and fast-forwards GitHub's main branch. Each push starts the Pages build.
To publish sooner, run the sync workflow on main. If the branches diverge, reconcile them in
Gerrit before retrying.

The sync uses the site's write-enabled deploy key. Its private key is the `SITE_SYNC_KEY` secret
in the `gerrit-sync` environment, restricted to the main branch.

The patcher, the loader libraries and the plugin bundles come from `site.tar.gz` on
assets.sunbird.tools, which sunbird's CI deploys on every push to `main`. This repo checks it every
10 minutes and redeploys when it changed.

## Local

```sh
nix develop
pnpm install
nu scripts/fetch.nu                 # or: nu scripts/fetch.nu ../sunbird after a local site build there
pnpm check
pnpm build
node tools/dev-server.ts <dir with base.apk, config.*.apk>
```

`worker/proxy.ts` is the Cloudflare Worker that adds CORS headers to the APK tracker.
