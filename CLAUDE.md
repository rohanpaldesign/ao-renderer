# ao-renderer

The Admired Objects renderer. `render.mjs` runs on GitHub Actions (`.github/workflows/render.yml`, every 10 minutes). It gets product photos for items the app's server couldn't (a photo the app already knows, else a Playwright Chromium visit to the page), removes the background here with `cut.py` (BiRefNet `birefnet-general` through rembg, MIT, on the runner's CPU) and sends the finished cut-out to `admiredobjects.com/api/render/*`, so the app spends none of its monthly Cloudflare image steps on it. Auth is a GitHub OIDC token, with no secrets. The app side, including how the token is verified, is in the private repo `rohanpaldesign/collectors`: `worker/render.ts`, `worker/oidc.ts` and `docs/13-paste-pipeline.md`.

Rules:
- Never add anti-detection or bot-check evasion (spoofed user agents, hiding `navigator.webdriver`, waiting out or solving challenges, stealth plugins). A store that blocks automated browsers is respected.
- This repo is public, so the logs are public. Never log URLs, item ids or page content.
- Keep the OIDC audience `admiredobjects-render` and the repo name in step with `RENDER_REPO` in the app. Renaming this repo breaks auth.
- `cut.py` must match the app: at most 1600px, cropped to the outline plus 3% air, and the same 64-bit dHash as `worker/png.ts`.
- Only MIT or Apache models (no AGPL ISNet, no non-commercial RMBG).
- No em or en dashes in docs or copy.
