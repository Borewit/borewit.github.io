[![pages-build-deployment](https://github.com/Borewit/borewit.github.io/actions/workflows/pages/pages-build-deployment/badge.svg)](https://github.com/Borewit/borewit.github.io/actions/workflows/pages/pages-build-deployment)

# Repository for [borewit.github.io](https://borewit.github.io)

The homepage is `index.html`, rendered by Jekyll. Edit `_data/projects.json` to
update project names, descriptions, links, and categories. Projects with a
`feature` appear in the results section and download cards. `npmPackage` names
the npm package; `includeInDownloadTotal` controls whether its downloads per
month count toward the combined total. Shared upstream work is shown separately.
An optional `summary` replaces `description` in the project list, for featured
projects whose description continues a sentence after the project name.

Jekyll renders project content and download statistics into HTML at build
time; the page loads no JavaScript.
Page styles live in `assets/css/site.css` and `assets/css/stats.css`.

## Sponsorship

`_data/sponsorship.json` holds the track-record figures shown under the download
statistics and the monthly tiers shown in the sponsor section. The tiers mirror
the [GitHub Sponsors listing](https://github.com/sponsors/Borewit); update both
together. Keep track-record figures as rounded lower bounds (such as `300+`) so
they stay true between updates.

## Download statistics

`_data/stats.json` holds npm downloads for the last complete UTC calendar month.
`scripts/update-stats.mjs` refreshes it. The
[Build and deploy site](.github/workflows/pages.yml) workflow runs the updater
daily, on every push to `main`, and on demand. It commits the file when it changes
and then builds and deploys the site.

The updater rewrites the file only when a new month is available or a tracked
package is missing, so it commits about once a month. Unscoped packages share one
bulk npm request; scoped packages are fetched one at a time, 300 ms apart. Network
errors, timeouts, HTTP 408/429, and server errors get up to four attempts with
exponential backoff, honouring `Retry-After` up to two minutes. If any package
fails, the file is left unchanged, the workflow shows a warning, and the site
deploys with the previous month. A package without data is shown as pending and
the combined total is withheld.

Update the statistics locally (Node.js 22 or later, no dependencies):

```sh
node scripts/update-stats.mjs
```

Run the network-free tests:

```sh
node --test test/update-stats.test.mjs
```

## Sponsor credit

The homepage acknowledges CodeRabbit with a small “Code reviews powered by”
credit in the support section. The official logo for
light backgrounds is stored locally, unchanged, at
`assets/images/sponsors/coderabbit.svg`, so visitors do not need to fetch it from
an external site.

Logo source: [CodeRabbit brand guidelines](https://www.coderabbit.ai/brand),
[orange logotype SVG](https://www.coderabbit.ai/content/assets/orange-typemark.svg).
Keep the supplied artwork, proportions, and clear space intact.
