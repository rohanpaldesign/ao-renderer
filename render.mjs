// Admired Objects renderer: a real Chrome that gets the product photo for items the server couldn't.
// Runs on GitHub Actions (.github/workflows/render.yml). Talks to admiredobjects.com with a GitHub OIDC token, no secret.
//
// For each queued item: open the store page like a person would, find the main product photo, then send back
//   1. the photo file itself, downloaded by this browser (full quality), or
//   2. a 2x screenshot of the photo on the page, or
//   3. a screenshot of the og:image opened on its own.
//
// This repo is public, so its logs are public: never print a URL, an item id or page text. Only counts and reasons.

const BASE = process.env.AO_BASE || 'https://admiredobjects.com'
const AUDIENCE = 'admiredobjects-render'
const BATCH = Number(process.env.AO_BATCH || 6)
const MAX_BYTES = 6 * 1024 * 1024
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const BLOCKED = /access denied|are you a (robot|human)|captcha|just a moment|verify you are human|request blocked|unusual traffic|pardon our interruption/i

async function oidc() {
  const u = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, t = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  if (!u || !t) throw new Error('no OIDC (needs permissions: id-token: write)')
  const r = await fetch(`${u}&audience=${AUDIENCE}`, { headers: { Authorization: `bearer ${t}` } })
  if (!r.ok) throw new Error(`OIDC ${r.status}`)
  return (await r.json()).value
}

async function ao(path, init = {}) {
  const token = await oidc() // fresh each call: the tokens are short-lived
  return fetch(`${BASE}/api${path}`, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } })
}

/** In the page: pick the main product photo, mark it, and return its best source URL. */
function pickPhoto() {
  const og = document.querySelector('meta[property="og:image"],meta[name="og:image"],meta[name="twitter:image"]')?.content || ''
  const stem = s => {
    try {
      return new URL(s, location.href).pathname.split('/').pop().toLowerCase()
        .replace(/\.(jpe?g|png|webp|avif|gif)$/, '').replace(/[_-]?\d{2,4}x\d{2,4}(_crop_\w+)?$/, '')
    } catch { return '' }
  }
  const ogStem = stem(og)
  const best = i => {
    const set = (i.srcset || '').split(',').map(s => s.trim().split(/\s+/)).filter(p => p[0])
      .map(([u, d]) => ({ u, w: parseFloat(d) || 0 })).sort((a, b) => b.w - a.w)
    return new URL(set[0]?.u || i.currentSrc || i.src, location.href).toString()
  }
  let top = null, topScore = -1
  for (const i of document.images) {
    const r = i.getBoundingClientRect()
    if (r.width < 150 || r.height < 150 || i.naturalWidth < 250) continue
    const cs = getComputedStyle(i)
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue
    if (i.closest('header,footer,nav,[role="banner"],[role="navigation"]')) continue
    let score = Math.min(r.width * r.height, 900 * 900) / 1000
    if (ogStem && (stem(i.currentSrc) === ogStem || stem(i.src) === ogStem)) score += 2000
    score -= Math.max(0, r.top + scrollY - 1200) / 4 // nearer the top of the page is likelier the hero photo
    if (score > topScore) { topScore = score; top = i }
  }
  document.querySelectorAll('[data-ao-pick]').forEach(e => e.removeAttribute('data-ao-pick'))
  if (top) top.setAttribute('data-ao-pick', '1')
  return { src: top ? best(top) : null, og: og ? new URL(og, location.href).toString() : null }
}

async function send(id, bytes, type) {
  const r = await ao(`/render/${id}`, { method: 'POST', headers: { 'Content-Type': type }, body: bytes })
  return r.ok
}

async function failed(id, error) {
  await ao(`/render/${id}/fail`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error }) }).catch(() => {})
  return error
}

/** Opens an image URL in the browser (with the product page as referer) and returns its bytes when usable. */
async function download(ctx, src, referer) {
  const p = await ctx.newPage()
  try {
    const res = await p.goto(src, { referer, timeout: 20000 })
    const type = (res?.headers()['content-type'] || '').split(';')[0].trim().toLowerCase()
    if (!res?.ok() || !/^image\/(png|jpeg|webp)$/.test(type)) return { page: p, file: null }
    const body = await res.body()
    if (body.length < 2000 || body.length > MAX_BYTES) return { page: p, file: null }
    return { page: p, file: { bytes: body, type } }
  } catch { return { page: p, file: null } }
}

async function renderOne(browser, item) {
  console.log(`::add-mask::${item.url}`)
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, deviceScaleFactor: 2, userAgent: UA, locale: 'en-US', timezoneId: 'America/Los_Angeles' })
  await ctx.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => undefined }))
  try {
    const page = await ctx.newPage()
    let res
    try { res = await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 30000 }) } catch { return failed(item.id, 'load') }
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})
    await page.waitForTimeout(1500)
    const title = await page.title().catch(() => '')
    if (BLOCKED.test(title) || (res && res.status() >= 400 && BLOCKED.test(await page.innerText('body').catch(() => '')))) return failed(item.id, 'blocked')
    if (res && (res.status() === 404 || res.status() === 410)) return failed(item.id, 'gone')

    let evalErr = ''
    const pick = await page.evaluate(pickPhoto).catch(e => { evalErr = String(e?.message || e).split('\n')[0].replace(/https?:\/\/\S+/g, '<url>').slice(0, 80); return { src: null, og: null } })
    // Safe diagnostics for the public log: no URL, id or page text.
    const diag = await page.evaluate(() => ({ imgs: document.images.length, big: [...document.images].filter(i => i.naturalWidth >= 250).length, og: !!document.querySelector('meta[property="og:image"]'), ld: document.querySelectorAll('script[type="application/ld+json"]').length, len: document.documentElement.outerHTML.length })).catch(() => ({}))
    console.log(`item: status=${res?.status()} ${JSON.stringify(diag)} pick=${!!pick.src}/${!!pick.og}${evalErr ? ' err=' + evalErr : ''}`)

    // 1. The photo file itself, fetched by this browser.
    for (const src of [pick.src, pick.og].filter(Boolean)) {
      const { page: p, file } = await download(ctx, src, page.url())
      if (file && await send(item.id, file.bytes, file.type)) return 'file'
      // 3 (kept for below): the image opened on its own, screenshotted.
      if (!file && p.url().startsWith('http')) {
        const shot = await p.locator('img').first().screenshot({ type: 'png', timeout: 8000 }).catch(() => null)
        if (shot && shot.length > 2000 && shot.length <= MAX_BYTES && await send(item.id, shot, 'image/png')) return 'image-shot'
      }
      await p.close().catch(() => {})
    }

    // 2. A 2x screenshot of the photo where it sits on the page.
    if (pick.src) {
      const el = page.locator('[data-ao-pick="1"]')
      await el.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {})
      await page.waitForTimeout(800)
      let shot = await el.screenshot({ type: 'png', timeout: 8000 }).catch(() => null)
      if (shot && shot.length > MAX_BYTES) shot = await el.screenshot({ type: 'jpeg', quality: 90, timeout: 8000 }).catch(() => null)
      if (shot && shot.length > 2000 && await send(item.id, shot, shot[0] === 0x89 ? 'image/png' : 'image/jpeg')) return 'page-shot'
    }
    return failed(item.id, pick.src || pick.og ? 'not-accepted' : 'no-photo')
  } finally {
    await ctx.close().catch(() => {})
  }
}

async function main() {
  // --peek: only report how many items are waiting (the workflow skips installing Chrome when there are none).
  if (process.argv.includes('--peek')) {
    const peek = await ao('/render/queue?peek=1')
    if (!peek.ok) throw new Error(`peek ${peek.status}`)
    const { waiting } = await peek.json()
    console.log(`waiting: ${waiting}`)
    if (process.env.GITHUB_OUTPUT) (await import('node:fs')).appendFileSync(process.env.GITHUB_OUTPUT, `waiting=${waiting}\n`)
    return
  }
  const { chromium } = await import('playwright')
  const q = await ao(`/render/queue?limit=${BATCH}`)
  if (!q.ok) throw new Error(`queue ${q.status}`)
  const { items } = await q.json()
  const browser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled'] })
  const tally = {}
  try {
    for (const item of items) {
      const how = await renderOne(browser, item).catch(() => 'error')
      tally[how] = (tally[how] || 0) + 1
    }
  } finally {
    await browser.close()
  }
  console.log(`done: ${JSON.stringify(tally)}`)
}

main().catch(e => { console.error(`renderer failed: ${String(e.message || e).replace(/https?:\/\/\S+/g, '<url>')}`); process.exit(1) })
