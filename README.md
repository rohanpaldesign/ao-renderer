# ao-renderer

Gets product photos for [Admired Objects](https://admiredobjects.com) items when a store turns servers away.

Some stores block requests from servers. Cloudflare's headless browser announces itself as a Cloudflare bot, so bot walls refuse it, and some stores send their page but not their photos. When that happens the item is saved without a photo. Every 10 minutes this workflow runs headless Chrome on GitHub Actions. It identifies honestly as an automated browser and does not try to get around bot checks: a store that blocks it is left alone, and the person can add their own photo or paste a screenshot. For each waiting item it opens the store page and finds the main product photo, then sends one of these back to Admired Objects for the usual cut-out:

1. the photo file, downloaded by the browser;
2. a 2x screenshot of the photo on the page;
3. a screenshot of the photo opened on its own.

## How it is secured

- There are no secrets. The workflow asks GitHub for an OIDC token (`permissions: id-token: write`, audience `admiredobjects-render`). The Worker checks the signature and that the token comes from this repository on `main` (`worker/oidc.ts` in the app repo). Forks and pull requests cannot get such a token.
- The repository is public, so its logs are public. The script never prints a URL, an item id or page text. It prints only counts and reasons, and masks each URL as well.

## API (on admiredobjects.com)

| Call | What it does |
| --- | --- |
| `GET /api/render/queue?peek=1` | Returns `{ waiting }` without claiming anything. If it is 0, the workflow skips installing Chrome. |
| `GET /api/render/queue?limit=6` | Returns `{ items: [{ id, url }] }`. Each item is claimed and handed out at most 3 times: 20 minutes, 3 hours and 24 hours apart. |
| `POST /api/render/:id` | The photo bytes (`image/png`, `image/jpeg` or `image/webp`, max 6 MB). The Worker cuts it out and saves it. |
| `POST /api/render/:id/fail` | `{ error }`, for counting only: `load`, `blocked`, `gone`, `no-photo`, `not-accepted`. |

## Upkeep

- GitHub turns off scheduled workflows after 60 days without activity in a public repo. If the renderer goes quiet, open Actions and enable the workflow again, or push any commit.
- To run it by hand, use Actions > render > Run workflow.
