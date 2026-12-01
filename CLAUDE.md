# ao-renderer

The Admired Objects renderer. `render.mjs` runs on GitHub Actions (`.github/workflows/render.yml`, every 10 minutes). It uses Playwright Chromium to get product photos for items the app's server couldn't, and sends them to `admiredobjects.com/api/render/*`. Auth is a GitHub OIDC token, with no secrets. The app side, including how the token is verified, is in the private repo `rohanpaldesign/collectors`: `worker/render.ts`, `worker/oidc.ts` and `docs/13-paste-pipeline.md`.

Rules:
- Never add anti-detection or bot-check evasion (spoofed user agents, hiding `navigator.webdriver`, waiting out or solving challenges, stealth plugins). A store that blocks automated browsers is respected.
- This repo is public, so the logs are public. Never log URLs, item ids or page content.
- Keep the OIDC audience `admiredobjects-render` and the repo name in step with `RENDER_REPO` in the app. Renaming this repo breaks auth.
- No em or en dashes in docs or copy.
