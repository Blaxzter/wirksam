/**
 * Renders the link-preview cards (`og:image`) for the public pages.
 *
 * One card per language for the landing page (public/og/wirksam-<locale>.png),
 * which pages without a card of their own share, and one for every page in
 * `src/lib/seo.ts` with a `taglineKey` (public/og/<locale>/<path>.jpg). All are
 * 1200×630, the size WhatsApp, Slack, LinkedIn and X all crop to.
 *
 * The cards are built from the running app rather than drawn separately: the
 * dev server serves the page, its drawing (the hero's shift board on the
 * landing page, `PageArt` on the others) is copied out of it in its finished
 * state, and the card around it is laid out with the app's own stylesheet and
 * theme tokens. A redesign shows up here the next time this runs.
 *
 * The images are committed; nothing runs at build or deploy time. Re-run after
 * adding a page, or changing a title, a tagline, a drawing, or the theme:
 *
 *   pnpm generate-og-images
 */
import { chromium } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createServer } from 'vite'

const ROOT = resolve(import.meta.dirname, '..')
const PUBLIC = join(ROOT, 'public')
const WIDTH = 1200
const HEIGHT = 630
const DOMAIN = 'wirksam.app'
/** Pages rendered at the same time. */
const WORKERS = 4

/** Runs in the browser: lays the card out over the page it is made from. */
function buildCard({ width, height, domain, tagline, proof }) {
  const own = tagline !== undefined
  const heading = document.querySelector('#app h1')
  const artEl = document.querySelector(own ? '[data-testid="page-art"]' : '#app [role="img"]')
  const logoSrc = document.querySelector('header img')?.getAttribute('src') ?? ''

  const card = document.createElement('div')
  card.id = 'og-card'
  card.style.cssText = `
    position: fixed; inset: 0 auto auto 0; z-index: 2147483647;
    width: ${width}px; height: ${height}px; overflow: hidden;
    display: grid; grid-template-columns: 1fr 470px; gap: 56px; align-items: center;
    padding: 64px 72px; box-sizing: border-box;
    background: var(--hero); color: var(--hero-foreground);
    font-family: inherit;
  `
  // The page's own colour, which its drawing is drawn in.
  card.style.setProperty('--art', getComputedStyle(artEl).getPropertyValue('--art'))

  // The same two tonal glows as the hero band (LandingSection.vue).
  const glow = document.createElement('div')
  glow.style.cssText = `
    position: absolute; inset: 0; pointer-events: none;
    background:
      radial-gradient(ellipse 90% 70% at 15% 0%,
        color-mix(in oklab, var(--hero-speck) var(--hero-speck-opacity), transparent) 0%, transparent 65%),
      radial-gradient(ellipse 100% 80% at 100% 100%,
        color-mix(in oklab, var(--hero-speck) var(--hero-speck-opacity), transparent) 0%, transparent 70%);
  `
  card.append(glow)

  const left = document.createElement('div')
  left.style.cssText =
    'position: relative; min-width: 0; display: flex; flex-direction: column; gap: 28px;'
  left.innerHTML = `
    <div style="display:flex; align-items:center; gap:14px;">
      <img src="${logoSrc}" alt="" style="width:56px; height:56px; border-radius:14px;" />
      <span style="font-size:34px; font-weight:700; letter-spacing:-0.01em;">WirkSam</span>
    </div>
    <h1 style="margin:0; font-size:50px; line-height:1.08; font-weight:700; letter-spacing:-0.02em; text-wrap:balance; overflow-wrap:break-word;"></h1>
  `
  left.querySelector('h1').textContent = heading.textContent.trim()

  if (own) {
    const line = document.createElement('p')
    line.style.cssText = 'margin:0; font-size:25px; line-height:1.4; opacity:0.9; text-wrap:pretty;'
    line.textContent = tagline
    left.append(line)
  } else {
    const list = document.createElement('ul')
    list.style.cssText =
      'margin:0; padding:0; list-style:none; display:flex; flex-direction:column; gap:10px; font-size:21px; opacity:0.88;'
    for (const text of proof) {
      const li = document.createElement('li')
      li.style.cssText = 'display:flex; align-items:center; gap:12px;'
      li.innerHTML =
        '<span style="width:8px; height:8px; border-radius:999px; background:var(--hero-speck); flex:none;"></span>'
      li.append(text)
      list.append(li)
    }
    left.append(list)
  }

  const site = document.createElement('span')
  site.style.cssText = 'font-size:20px; font-weight:600; opacity:0.75;'
  site.textContent = domain
  left.append(site)

  // The finished drawing itself, on a solid card so it reads at preview size.
  const right = document.createElement('div')
  right.style.cssText = 'position: relative; color: var(--foreground);'
  const clone = artEl.cloneNode(true)
  clone.removeAttribute('role')
  clone.style.background = 'var(--card)'
  clone.style.color = 'var(--foreground)'
  if (own) {
    // Laid out as wide as on the page and scaled down, or the terminal's
    // commands would wrap in the middle of a word.
    clone.style.width = '580px'
    clone.style.zoom = String(470 / 580)
  }
  right.append(clone)

  card.append(left, right)
  document.body.append(card)

  // Nothing may be cut off: the card has a fixed height and clips.
  const box = left.getBoundingClientRect()
  return box.top >= 32 && box.bottom <= height - 32 && left.scrollWidth <= left.clientWidth
}

const server = await createServer({
  root: ROOT,
  logLevel: 'error',
  server: { port: 0, strictPort: false },
})
await server.listen()
const base = server.resolvedUrls.local[0].replace(/\/$/, '')
const { PUBLIC_LOCALES, PUBLIC_PAGES, localizedPath, ogImagePath } =
  await server.ssrLoadModule('/src/lib/seo.ts')

const messages = Object.fromEntries(
  PUBLIC_LOCALES.map((locale) => [
    locale,
    { preauth: JSON.parse(readFileSync(join(ROOT, `src/locales/${locale}/preauth.json`), 'utf8')) },
  ]),
)
const text = (locale, key) => key.split('.').reduce((node, part) => node[part], messages[locale])

const jobs = PUBLIC_PAGES.filter((page) => page.routeName === 'landing' || page.taglineKey).flatMap(
  (page) => PUBLIC_LOCALES.map((locale) => ({ page, locale })),
)

async function renderCard(browser, { page, locale }) {
  const { path, taglineKey } = page
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    // Reduced motion makes the drawings skip their animation and show the
    // finished picture straight away.
    reducedMotion: 'reduce',
    colorScheme: 'light',
  })
  await context.addInitScript((language) => {
    localStorage.setItem('vueuse-color-scheme', 'light')
    localStorage.setItem('wirksam-palette', 'default')
    localStorage.setItem('locale', language)
  }, locale)
  const tab = await context.newPage()
  await tab.goto(base + localizedPath(path, locale))

  const art = tab.locator(taglineKey ? '[data-testid="page-art"]' : '#app [role="img"]').first()
  await art.waitFor()
  // The roster board fills up; the "you" badge is the last thing it shows.
  if (!taglineKey || (await art.getAttribute('data-art')) === 'roster') {
    await tab.waitForFunction(() =>
      [...document.querySelectorAll('#app [role="img"] li span')].some(
        (el) => el.classList.contains('bg-primary') && el.classList.contains('absolute'),
      ),
    )
  }

  const fits = await tab.evaluate(buildCard, {
    width: WIDTH,
    height: HEIGHT,
    domain: DOMAIN,
    tagline: taglineKey && text(locale, taglineKey),
    proof: ['free', 'noInstall', 'privacy'].map((key) =>
      text(locale, `preauth.landing.hero.proof.${key}`),
    ),
  })
  const image = ogImagePath(page, locale)
  if (!fits) throw new Error(`The text does not fit on ${image}`)

  await tab
    .locator('#og-card img')
    .first()
    .evaluate((img) => img.decode())
  const file = join(PUBLIC, image)
  mkdirSync(dirname(file), { recursive: true })
  await tab.locator('#og-card').screenshot({
    path: file,
    // A third of the size of a PNG, which leaves plenty of room under the size
    // above which messengers drop a preview image.
    ...(taglineKey && { type: 'jpeg', quality: 92 }),
  })
  console.log(`  public${image}`)
  await context.close()
}

const browser = await chromium.launch()
try {
  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) await renderCard(browser, job)
    }),
  )
} finally {
  await browser.close()
  await server.close()
}
