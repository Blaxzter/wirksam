/**
 * Drive a running app through a list of screens and freeze each one.
 *
 * Writes the neutral format described in README.md ("The atlas format"): `atlas.json`, one folder per
 * screen with `shot.png` and `page.html`, and shared, content-addressed files in `assets/`. A viewer
 * needs nothing else; `canvas.mjs` is one consumer of it.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { snapshot } from './snapshot.mjs'

export const FORMAT = 'ui-atlas/1'

/** An entrance animation would play again in the frozen page, starting from "hidden". */
export const FREEZE = '*,*::before,*::after{animation:none!important;transition:none!important}'

const URL_RE = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g
const hash = (data) => createHash('sha256').update(data).digest('hex').slice(0, 16)

/** One entry per screen and device: `home`, `home--phone`. */
export function expand(screens, devices) {
  return screens.flatMap((screen) =>
    (screen.devices ?? Object.keys(devices)).map((device) => ({
      ...screen,
      device,
      screen: screen.id,
      id: device === 'desktop' ? screen.id : `${screen.id}--${device}`,
    })),
  )
}

/**
 * @param {object} o
 * @param {import('playwright').BrowserType} o.chromium
 * @param {object} o.config   the app's config, see `atlas.config.mjs`
 * @param {object[]} o.screens expanded screens (see `expand`)
 * @param {string} o.out      output folder
 * @param {object} o.context  whatever the app's `setup`/`path` functions need (ids, tokens)
 */
export async function capture({ chromium, postcss, config, screens, out, context, concurrency = 6 }) {
  mkdirSync(join(out, 'assets'), { recursive: true })
  const manifestFile = join(out, 'atlas.json')
  const previous = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : null
  const browser = await chromium.launch({ args: [`--lang=${config.locale}`] })
  const assets = new Map()
  const done = []
  const failures = []

  const queue = [...screens]
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (let screen = queue.shift(); screen; screen = queue.shift()) {
        const started = Date.now()
        for (let attempt = 1; ; attempt++) {
          try {
            done.push(await captureOne(screen))
            console.log(`✓ ${screen.id}  ${((Date.now() - started) / 1000).toFixed(1)} s`)
            break
          } catch (error) {
            const reason = String(error).split('\n').slice(0, 3).join(' ')
            if (attempt < 3 && !/strict mode/.test(reason)) continue
            failures.push({ id: screen.id, reason })
            console.log(`✗ ${screen.id}: ${reason}`)
            break
          }
        }
      }
    }),
  )
  await browser.close()

  // A filtered run replaces only what it captured.
  const fresh = new Map(done.map((s) => [s.id, s]))
  const kept = (previous?.screens ?? []).filter((s) => !fresh.has(s.id))
  const rank = new Map((config.order ?? []).map((id, i) => [id, i]))
  const all = [...kept, ...done].sort((a, b) => (rank.get(a.id) ?? 1e6) - (rank.get(b.id) ?? 1e6))
  const atlas = {
    format: FORMAT,
    app: config.app,
    capturedAt: new Date().toISOString(),
    commit: config.commit ?? null,
    locale: config.locale,
    devices: config.devices,
    pages: config.pages,
    screens: all.filter((s) => !rank.size || rank.has(s.id)),
  }
  writeFileSync(manifestFile, JSON.stringify(atlas, null, 1))
  return { atlas, failures }

  async function captureOne(screen) {
    const device = config.devices[screen.device]
    const ctx = await browser.newContext({
      viewport: { width: device.width, height: device.height },
      isMobile: !!device.touch,
      hasTouch: !!device.touch,
      colorScheme: screen.theme ?? 'light',
      reducedMotion: 'reduce',
      locale: config.locale,
      timezoneId: config.timezone,
      deviceScaleFactor: 1,
    })
    try {
      ctx.setDefaultTimeout(8_000)
      const page = await ctx.newPage()
      const problems = []
      const quiet = trackRequests(page)
      page.on('pageerror', (e) => problems.push(`pageerror ${String(e).split('\n')[0]}`))
      page.on('response', (r) => {
        const path = new URL(r.url()).pathname
        if (r.status() >= 400 && !(config.expectedFailures ?? []).some((re) => re.test(path))) {
          problems.push(`${r.status()} ${r.request().method()} ${path}`)
        }
      })
      await config.enter(page, screen, context)
      const path = typeof screen.path === 'function' ? screen.path(context) : screen.path
      await page.goto(config.baseUrl + path)
      await settle(page, quiet)
      if (screen.setup) {
        await screen.setup(page, context, screen)
        await settle(page, quiet)
      }
      // An app that crashed or never came up is no screen; the caller tries again.
      const broken = await page.evaluate((sel) => {
        if (sel && document.querySelector(sel)) return 'the page shows an error'
        return document.body.innerText.trim() ? null : 'the page is blank'
      }, config.broken ?? null)
      if (broken) throw new Error([broken, ...problems].join('; '))
      await page.evaluate((sels) => {
        for (const sel of sels) for (const el of document.querySelectorAll(sel)) el.remove()
      }, config.strip ?? [])
      if (screen.full !== false) await grow(page, device, screen.maxHeight ?? config.maxHeight ?? 3200)

      const dir = join(out, 'screens', screen.id)
      mkdirSync(dir, { recursive: true })
      await page.screenshot({ path: join(dir, 'shot.png') })
      const snap = await page.evaluate(snapshot, config.strip ?? [])
      const styles = await saveStyles(page, snap)
      const markup = await saveMarkup(page, snap)
      const frame = {
        lang: snap.lang,
        html: { class: snap.htmlClass, style: snap.htmlStyle, data: snap.htmlData },
        body: { class: snap.bodyClass, style: snap.bodyStyle },
      }
      writeFileSync(join(dir, 'page.html'), standalone(snap, frame, styles, markup))
      writeFileSync(join(dir, 'body.html'), markup)
      for (const p of new Set(problems)) console.log(`    ${screen.id}: ${p}`)
      return {
        id: screen.id,
        screen: screen.screen,
        device: screen.device,
        theme: screen.theme ?? 'light',
        page: screen.page,
        group: screen.group,
        title: screen.title,
        as: screen.as ?? null,
        route: screen.route ?? null,
        path,
        width: snap.width,
        height: snap.height,
        shot: `screens/${screen.id}/shot.png`,
        html: `screens/${screen.id}/page.html`,
        body: `screens/${screen.id}/body.html`,
        styles,
        frame,
        problems: [...new Set(problems)],
      }
    } finally {
      await ctx.close()
    }
  }

  async function settle(page, quiet) {
    await quiet()
    await page.evaluate(() => document.fonts.ready)
    if (config.ready) await config.ready(page)
    await page.waitForTimeout(200)
    // A sheet still sliding in would be captured halfway; endless animations never finish.
    await page.evaluate(() => Promise.race([
      Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))),
      new Promise((done) => setTimeout(done, 2000)),
    ]).then(() => {}))
    await quiet()
  }

  /** Make the window as tall as its longest scroller, so the whole page is on the board. */
  async function grow(page, device, max) {
    const extra = await page.evaluate(() => {
      let need = 0
      for (const el of document.querySelectorAll('html, body, body *')) {
        const isPage = el === document.scrollingElement || el === document.body
        if (!isPage && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue
        need = Math.max(need, el.scrollHeight - el.clientHeight)
      }
      return need
    })
    if (extra <= 4) return
    await page.setViewportSize({ width: device.width, height: Math.min(max, device.height + extra) })
    await page.waitForTimeout(350)
  }

  /** Save one stylesheet per distinct content and return their paths in cascade order. */
  async function saveStyles(page, snap) {
    const paths = []
    for (const sheet of snap.sheets) {
      const unused = new Set(sheet.unused.map(normal))
      const root = postcss.parse(sheet.text)
      root.walkRules((rule) => {
        if (unused.has(normal(rule.selector))) rule.remove()
      })
      let css = root.toString()
      const base = sheet.href || snap.url
      for (const url of new Set([...css.matchAll(URL_RE)].map((m) => m[2]))) {
        const file = await saveAsset(page, url, base)
        if (file) css = css.split(url).join(file)
      }
      const name = `${hash(css)}.css`
      writeFileSync(join(out, 'assets', name), css)
      paths.push(`assets/${name}`)
    }
    return paths
  }

  /** Pictures in the markup become files of the atlas; `asset:<name>` marks where one belongs. */
  async function saveMarkup(page, snap) {
    let markup = snap.markup
    const attrs = [...markup.matchAll(/\s(src|href|xlink:href|poster)="([^"]+)"/g)]
    const urls = new Set(attrs.filter((m) => m[1] !== 'href' || /\.(svg|png|jpe?g|webp|gif)(\?|$)/i.test(m[2])).map((m) => m[2]))
    for (const m of markup.matchAll(URL_RE)) urls.add(m[2].replaceAll('&quot;', ''))
    for (const url of urls) {
      const file = await saveAsset(page, url.replaceAll('&amp;', '&'), snap.url)
      if (file) markup = markup.split(`"${url}"`).join(`"asset:${file}"`).split(url).join(`asset:${file}`).split('asset:asset:').join('asset:')
    }
    return markup
      .replace(/data-atlas-canvas="(\d+)"/g, (_, i) => {
        const data = Buffer.from(snap.canvases[Number(i)].split(',')[1], 'base64')
        const name = `${hash(data)}.png`
        writeFileSync(join(out, 'assets', name), data)
        return `src="asset:${name}"`
      })
      .replace(/\ssrcset="[^"]*"/g, '')
  }

  async function saveAsset(page, raw, base) {
    if (!raw || /^(data:|asset:|#|mailto:|tel:)/.test(raw)) return null
    let abs
    try {
      abs = new URL(raw, base).href
    } catch {
      return null
    }
    if (!abs.startsWith('blob:') && !config.assetOrigins.some((o) => abs.startsWith(o))) return null
    if (assets.has(abs)) return assets.get(abs)
    let data
    let type
    if (abs.startsWith('blob:')) {
      const [b64, contentType] = await page.evaluate(async (u) => {
        const r = await fetch(u)
        const bytes = new Uint8Array(await r.arrayBuffer())
        let s = ''
        for (const b of bytes) s += String.fromCharCode(b)
        return [btoa(s), r.headers.get('content-type') || '']
      }, abs)
      data = Buffer.from(b64, 'base64')
      type = contentType
    } else {
      const res = await page.request.get(abs, { headers: config.assetHeaders ?? {} })
      if (!res.ok()) return null
      data = await res.body()
      type = res.headers()['content-type'] || ''
    }
    if (/html|json/.test(type)) return null
    const name = `${hash(data)}.${extension(abs, type)}`
    writeFileSync(join(out, 'assets', name), data)
    if (!abs.startsWith('blob:')) assets.set(abs, name)
    return name
  }
}

/**
 * Quiet means no request for 300 ms, event streams aside: an app with a live connection never gets to
 * Playwright's `networkidle`.
 */
function trackRequests(page) {
  const open = new Set()
  let last = Date.now()
  page.on('request', (r) => {
    if (r.resourceType() !== 'eventsource') open.add(r)
    last = Date.now()
  })
  for (const event of ['requestfinished', 'requestfailed']) {
    page.on(event, (r) => {
      open.delete(r)
      last = Date.now()
    })
  }
  return async () => {
    const start = Date.now()
    while ((open.size || Date.now() - last < 300) && Date.now() - start < 8000) await page.waitForTimeout(50)
  }
}

const normal = (selector) => selector.replace(/\s+/g, ' ').replace(/::?(before|after)/g, ':$1').trim()

function extension(url, type) {
  for (const [needle, ext] of [['svg', 'svg'], ['png', 'png'], ['jpeg', 'jpg'], ['webp', 'webp'], ['gif', 'gif'], ['woff2', 'woff2']]) {
    if (type.includes(needle)) return ext
  }
  return /\.([a-z0-9]{2,5})(\?|$)/i.exec(new URL(url).pathname)?.[1].toLowerCase() ?? 'bin'
}

const attr = (v) => String(v).replaceAll('&', '&amp;').replaceAll('"', '&quot;')

/** The frozen page as a file of its own: open it in a browser, or put it in an `<iframe>`. */
function standalone(snap, frame, styles, markup) {
  const data = frame.html.data.map(([k, v]) => ` ${k}="${attr(v)}"`).join('')
  return `<!doctype html>
<html lang="${attr(frame.lang)}" class="${attr(frame.html.class)}" style="${attr(frame.html.style)}"${data}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${snap.width}">
<title>${attr(snap.title)}</title>
${styles.map((s) => `<link rel="stylesheet" href="../../${s}">`).join('\n')}
<style>${FREEZE}</style>
</head>
<body class="${attr(frame.body.class)}" style="${attr(frame.body.style)}">
${markup.replaceAll('asset:', '../../assets/')}
</body>
</html>
`
}
