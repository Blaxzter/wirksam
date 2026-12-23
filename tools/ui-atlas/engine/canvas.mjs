/**
 * Turn an atlas (README.md, "The atlas format") into the files of a Design canvas on claude.ai: one
 * editable artboard per screen, a map of the user journeys, and a page of before/after pairs.
 *
 * The pages written here are rewritten on every build. Everything else on the live canvas (the
 * "Drafts" page, stickies, pages people added) is carried over from `live-canvas.json`.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { FREEZE } from './capture.mjs'

const GAP = 80
const ROW_GAP = 140
const TITLE = 250
/** Size of a picture on the journey map. */
const DESKTOP = [320, 200]
const PHONE = [180, 360]
const HTML = 'atlas-html'
const BODY = 'atlas-body'
/** Media queries whose answer is the device's, not that of whoever looks at the canvas. */
const DEVICE_QUERY = /width|height|orientation|pointer|hover/
const attr = (v) => String(v).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 34)
const load = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null)

/**
 * @param {object} o
 * @param {string} o.atlasDir   the atlas to publish
 * @param {string} [o.beforeDir] an older atlas, for the before/after page
 * @param {string} o.out        output folder
 * @param {object[]} o.flows    see `screens/flows.mjs`
 * @param {object} [o.review]   `{ status: {screenId: 'fixed'|'good'|'open'}, pairs: [{ id, title, notes }] }`
 */
export async function buildCanvas({ postcss, chromium, atlasDir, beforeDir, out, title, flows, review = {} }) {
  const project = join(out, 'project')
  rmSync(project, { recursive: true, force: true })
  for (const dir of ['_css', '_assets', '_thumbs']) mkdirSync(join(project, dir), { recursive: true })
  const atlas = load(join(atlasDir, 'atlas.json'))
  const before = beforeDir ? load(join(beforeDir, 'atlas.json')) : null
  const byId = new Map(atlas.screens.map((s) => [s.id, s]))
  const deviceAnswers = await answerDeviceQueries()
  const boards = {}
  const order = []
  const notes = {}
  const add = (key, html, board) => {
    writeFileSync(join(project, key), html)
    boards[key] = board
    order.push(key)
  }

  // ── The journeys ──
  await thumbnails()
  const map = await measured(journeyMap())
  add('Main.dc.html', page({ title: 'User journeys', body: map.html, w: map.w, h: map.h }), { x: 0, y: 0, w: map.w, h: map.h, title: 'User journeys', page: 'map' })

  // ── Before and after ──
  const pairs = (review.pairs ?? []).filter((p) => byId.has(p.id) && before?.screens.some((s) => s.id === p.id))
  let y = TITLE
  for (const pair of pairs) {
    const now = byId.get(pair.id)
    const old = before.screens.find((s) => s.id === pair.id)
    notes[`t-${slug(pair.id)}`] = { x: 0, y: y - 230, text: pair.title, kind: 'title1', maxW: Math.max(1200, old.width + now.width + GAP), page: 'changes' }
    let x = 0
    for (const [prefix, screen, dir, label] of [['before', old, beforeDir, 'Before'], ['after', now, atlasDir, 'After']]) {
      add(`${prefix}-${pair.id}.dc.html`, artboard(screen, dir), { x, y, w: screen.width, h: screen.height, title: `${label}: ${now.title}`, page: 'changes' })
      x += screen.width + GAP
    }
    if (pair.notes?.length) notes[`n-${slug(pair.id)}`] = { x, y, w: 560, text: pair.notes.map((n) => `• ${n}`).join('\n\n'), fill: 'green', size: 'l', page: 'changes' }
    y += Math.max(old.height, now.height) + ROW_GAP + TITLE
  }

  // ── Every screen, in rows by page and group; the phone stands next to its desktop ──
  for (const p of atlas.pages) {
    const items = atlas.screens.filter((s) => s.page === p.id)
    let top = TITLE
    for (const group of [...new Set(items.map((s) => s.group))]) {
      const row = items.filter((s) => s.group === group)
      const lines = []
      let line = []
      let width = 0
      for (const id of [...new Set(row.map((s) => s.screen))]) {
        const set = row.filter((s) => s.screen === id)
        const w = set.reduce((sum, s) => sum + s.width + GAP, 0)
        if (line.length && width + w > 9600) {
          lines.push(line)
          line = []
          width = 0
        }
        line.push(...set)
        width += w
      }
      lines.push(line)
      const widest = Math.max(...lines.map((l) => l.reduce((sum, s) => sum + s.width + GAP, 0)))
      notes[`g-${p.id}-${slug(group)}`] = { x: 0, y: top - 230, text: group, kind: 'title1', maxW: Math.max(1200, widest), page: p.id }
      for (const l of lines) {
        let x = 0
        for (const s of l) {
          add(`${s.id}.dc.html`, artboard(s, atlasDir), { x, y: top, w: s.width, h: s.height, title: `${s.title}${s.device === 'desktop' ? '' : ` (${s.device})`}`, page: p.id })
          x += s.width + GAP
        }
        top += Math.max(...l.map((s) => s.height)) + ROW_GAP
      }
      top += TITLE
    }
  }

  const pages = [
    { id: 'map', name: 'User journeys' },
    ...(pairs.length ? [{ id: 'changes', name: 'Before and after' }] : []),
    ...atlas.pages.map(({ id, name }) => ({ id, name })),
    { id: 'drafts', name: 'Drafts' },
  ]
  notes['drafts-how'] = { x: 0, y: 0, w: 520, page: 'drafts', fill: 'blue', text: 'Drafts: duplicate a screen from another page onto this one and change the copy. The other pages are rebuilt from the running app on every update, so changes made there are lost. This page stays.' }

  const live = load(join(out, 'live-canvas.json'))
  const canvas = merge({ v: 3, createdOnFiles: { v: 1, at: new Date().toISOString() }, title, launch: { view: 'canvas', page: 'map' }, pages, boards, order, notes, designSystems: [] }, live)
  writeFileSync(join(project, 'canvas.json'), JSON.stringify(canvas, null, 1))

  // What the publish sends: batches below the limits of one call, the index last.
  const files = []
  const walk = (dir, rel) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (f.isDirectory()) walk(join(dir, f.name), `${rel}${f.name}/`)
      else files.push({ as: `project/${rel}${f.name}`, path: join(dir, f.name).replaceAll('\\', '/') })
    }
  }
  walk(project, '')
  files.sort((a, b) => Number(a.as.endsWith('canvas.json')) - Number(b.as.endsWith('canvas.json')))
  const mine = new Set(files.map((f) => f.as))
  const owned = new Set(pages.map((p) => p.id).filter((id) => id !== 'drafts'))
  const remove = Object.entries(live?.boards ?? {}).filter(([k, v]) => owned.has(v.page ?? 'map') && !mine.has(`project/${k}`)).map(([k]) => `project/${k}`)
  writeFileSync(join(out, 'publish.json'), JSON.stringify({ files, remove }, null, 1))
  return { boards: order.length, files: files.length, pairs: pairs.length }

  /* ── artboards ── */

  function artboard(screen, dir) {
    const use = (name) => {
      copyFileSync(join(dir, 'assets', name), join(project, '_assets', name))
      return `./_assets/${name}`
    }
    const styles = [stylesheet(dir, screen.device)]
    const markup = readFileSync(join(dir, screen.body), 'utf8')
      .replace(/asset:([a-f0-9]{16}\.[a-z0-9]+)/g, (_, name) => use(name))
      // The artboard runtime reads double braces as placeholders; app text never means that.
      .replace(/\{\{/g, '{\u200b{')
      .replace(/\}\}/g, '}\u200b}')
    const { html, body } = screen.frame
    const device = atlas.devices[screen.device]
    const data = html.data.map(([k, v]) => ` ${k}="${attr(v)}"`).join('')
    const w = screen.width
    const h = screen.height
    return page({
      title: screen.title, w, h, lang: screen.frame.lang, styles, extra: device.touch ? '*{scrollbar-width:none!important}' : '',
      // `transform` makes the board, not the window, what `position: fixed` holds on to.
      body: `<div class="${HTML} ${attr(html.class)}"${data} style="${attr(html.style)};--atlas-vh:${(screen.window ?? h) / 100}px;--atlas-vw:${w / 100}px;width:${w}px;height:${h}px;position:relative;overflow:hidden;transform:translate(0)">
<div class="${BODY} ${attr(body.class)}" style="${attr(body.style)};width:100%;height:100%;position:relative;overflow:hidden">
${markup}
</div>
</div>`,
    })
  }

  /**
   * One stylesheet per device, for all its screens. The canvas decides how wide the window around an artboard is, so what
   * depends on window and pointer is settled here: such queries become their answer, `vh` and `vw` a share of
   * the board. `html` and `body` rules move to the two wrappers, since the artboard has its own.
   */
  function stylesheet(dir, device) {
    const name = `${dir === beforeDir ? 'before-' : ''}${device}.css`
    const target = join(project, '_css', name)
    if (existsSync(target)) return `./_css/${name}`
    const root = postcss.root()
    for (const file of sheetsOf(dir === beforeDir ? before : atlas, device)) root.append(postcss.parse(readFileSync(join(dir, file), 'utf8')))
    root.walkAtRules('media', (rule) => {
      if (!DEVICE_QUERY.test(rule.params)) return
      if (deviceAnswers.get(`${device} ${rule.params}`)) rule.replaceWith(rule.nodes)
      else rule.remove()
    })
    root.walkDecls((decl) => {
      if (/\d(s|d|l)?v[hw]\b/.test(decl.value)) {
        decl.value = decl.value.replace(/(-?\d*\.?\d+)(?:s|d|l)?v([hw])\b/g, 'calc($1 * var(--atlas-v$2))')
      }
    })
    root.walkRules((rule) => {
      if (rule.parent?.type === 'atrule' && /keyframes/i.test(rule.parent.name)) return
      rule.selector = rule.selector
        .replace(/(^|[\s>+~,(])html(?=$|[\s.#:[>+~,)])/g, `$1.${HTML}`)
        .replace(/(^|[\s>+~,(])body(?=$|[\s.#:[>+~,)])/g, `$1.${BODY}`)
    })
    const css = root.toString().replace(/url\((['"]?)([a-f0-9]{16}\.[a-z0-9]+)\1\)/g, (_, q, asset) => {
      copyFileSync(join(dir, 'assets', asset), join(project, '_assets', asset))
      return `url(${q}../_assets/${asset}${q})`
    })
    writeFileSync(target, css)
    return `./_css/${name}`
  }

  /** Every sheet any screen of the device uses, the ones most screens share first. */
  function sheetsOf(set, device) {
    const count = new Map()
    for (const s of set.screens.filter((s) => s.device === device)) for (const f of s.styles) count.set(f, (count.get(f) ?? 0) + 1)
    return [...count].sort((x, y) => y[1] - x[1]).map(([f]) => f)
  }

  /** Ask a browser that poses as each device which of those queries hold there. */
  async function answerDeviceQueries() {
    const answers = new Map()
    const queries = new Set()
    for (const [dir, set] of [[atlasDir, atlas], [beforeDir, before]]) {
      for (const file of new Set((set?.screens ?? []).flatMap((s) => s.styles))) {
        postcss.parse(readFileSync(join(dir, file), 'utf8')).walkAtRules('media', (r) => {
          if (DEVICE_QUERY.test(r.params)) queries.add(r.params)
        })
      }
    }
    const browser = await chromium.launch()
    for (const [device, { width, height, touch }] of Object.entries(atlas.devices)) {
      const tab = await browser.newPage({ viewport: { width, height }, isMobile: !!touch, hasTouch: !!touch })
      // Without this a phone lays pages out 980 px wide.
      await tab.setContent('<meta name="viewport" content="width=device-width">')
      const held = await tab.evaluate((list) => list.map((q) => matchMedia(q).matches), [...queries])
      ;[...queries].forEach((q, i) => answers.set(`${device} ${q}`, held[i]))
    }
    await browser.close()
    return answers
  }

  function page({ title: name, body, w, h, lang = 'en', styles = [], extra = '' }) {
    return `<!doctype html>
<html lang="${attr(lang)}">
<head>
<meta charset="utf-8">
<title>${attr(name)}</title>
<script src="./support.js"></script>
${styles.map((s) => `<link rel="stylesheet" href="${s}">`).join('\n')}
<style>${styles.length ? FREEZE + extra : ''}</style>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0}
</style>
</helmet>
${body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='${JSON.stringify({ $preview: { width: w, height: h } })}'>
class Component extends DCLogic {
  componentDidMount() {
    requestAnimationFrame(function () {
      document.querySelectorAll('[data-atlas-scroll]').forEach(function (el) {
        var at = el.getAttribute('data-atlas-scroll').split(',')
        el.scrollTop = Number(at[0])
        el.scrollLeft = Number(at[1])
      })
    })
  }
  renderVals() {
    return {}
  }
}
</script>
</body>
</html>
`
  }

  /* ── the map ── */

  function screenFor(id, device) {
    return byId.get(device === 'desktop' ? id : `${id}--${device}`) ?? byId.get(id)
  }

  /** One strip of pictures per journey: a file each would be most of what a publish sends. */
  async function thumbnails() {
    const browser = await chromium.launch()
    await Promise.all(flows.map(async (f) => {
      const [w, h] = f.device === 'phone' ? PHONE : DESKTOP
      const pictures = stopsOf(f).map((s) => `<div style="width:${w}px;height:${h}px;overflow:hidden"><img style="width:${w}px;display:block" src="data:image/png;base64,${readFileSync(join(atlasDir, s.shot)).toString('base64')}"></div>`)
      const tab = await browser.newPage({ viewport: { width: w * pictures.length, height: h }, deviceScaleFactor: 2 })
      await tab.setContent(`<body style="margin:0;display:flex">${pictures.join('')}`)
      await tab.evaluate(() => Promise.all([...document.images].map((i) => i.decode())))
      await tab.screenshot({ path: join(project, '_thumbs', `${f.id}.jpg`), type: 'jpeg', quality: 80 })
    }))
    await browser.close()
  }

  function stopsOf(flow) {
    return flow.screens.map((id) => screenFor(id, flow.device)).filter(Boolean)
  }

  /** The map's height is whatever its lanes come to. */
  async function measured(map) {
    const browser = await chromium.launch()
    const tab = await browser.newPage({ viewport: { width: map.w, height: 900 } })
    await tab.setContent(`<body style="margin:0">${map.html}`)
    const h = await tab.evaluate(() => Math.ceil(document.body.firstElementChild.getBoundingClientRect().height))
    await browser.close()
    return { ...map, h }
  }

  function journeyMap() {
    const status = { good: ['Looks the same', '#5b6472'], fixed: ['Improved', '#1f6f43'], open: ['Open point', '#b3470b'] }
    const widest = Math.max(...flows.map((f) => f.screens.length * ((f.device === 'phone' ? PHONE[0] : DESKTOP[0]) + 64)))
    const w = 128 + 300 + widest
    const lanes = flows.map((f) => {
      const [tw, th] = f.device === 'phone' ? PHONE : DESKTOP
      const all = stopsOf(f)
      const stops = all.map((s, i) => {
        const [label, color] = status[review.status?.[s.id]] ?? [null, '#5b6472']
        const arrow = i ? `<svg aria-hidden="true" width="40" height="16" viewBox="0 0 40 16" style="flex:none;margin:${th / 2 - 8}px 12px 0" fill="none" stroke="#2c5530" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8h34M30 2l6 6-6 6"/></svg>` : ''
        return `${arrow}<div style="flex:none;width:${tw}px;display:flex;flex-direction:column;gap:8px"><a href="${s.id}.dc.html" aria-label="${attr(s.title)}" style="display:block;height:${th}px;background:url(./_thumbs/${f.id}.jpg) -${i * tw}px 0 / ${all.length * tw}px ${th}px;border-radius:${f.device === 'phone' ? 18 : 10}px;overflow:hidden;box-shadow:0 0 0 1px rgba(44,40,32,.18),0 8px 20px rgba(44,40,32,.12)"></a><div style="font-size:16px;font-weight:600;line-height:1.3">${attr(s.title)}</div>${label ? `<div style="font-size:14px;color:${color}">${label}</div>` : ''}</div>`
      }).join('')
      return `<section style="display:flex;align-items:flex-start;padding:32px 0;border-top:1px solid #d9cfbd"><div style="flex:none;width:270px;margin-right:30px"><h2 style="margin:0;font-size:22px;line-height:1.25">${attr(f.who)}</h2><p style="margin:8px 0 0;font-size:17px;line-height:1.45;color:#5a5346">${attr(f.goal)}</p></div>${stops}</section>`
    }).join('\n')
    return { w, html: `<div style="width:${w}px;box-sizing:border-box;padding:64px;background:#f3ecdf;color:#262219;font-family:system-ui,'Segoe UI',sans-serif">
<h1 style="margin:0;font-size:48px;line-height:1.1">${attr(title)}</h1>
<p style="margin:14px 0 36px;font-size:19px;color:#5a5346">Every picture opens its screen. Captured from the running app on ${new Date(atlas.capturedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}, version ${attr(atlas.commit ?? '')}, ${atlas.screens.length} screens.</p>
${lanes}
</div>` }
  }

  function merge(gen, live) {
    if (!live) return gen
    const mine = new Set(gen.pages.map((p) => p.id).filter((id) => id !== 'drafts'))
    const theirs = (item) => !mine.has(item.page ?? 'map')
    const hadDrafts = live.pages?.some((p) => p.id === 'drafts')
    const result = { ...live, ...gen, createdOnFiles: live.createdOnFiles, title: live.title, designSystems: live.designSystems ?? [] }
    result.pages = [...gen.pages, ...(live.pages ?? []).filter((p) => !gen.pages.some((q) => q.id === p.id))]
    result.boards = { ...gen.boards }
    for (const [k, v] of Object.entries(live.boards ?? {})) if (theirs(v)) result.boards[k] ??= v
    result.order = [...gen.order, ...(live.order ?? []).filter((k) => !gen.boards[k] && result.boards[k])]
    result.notes = { ...gen.notes }
    if (hadDrafts) delete result.notes['drafts-how']
    // Titles and change notes are the build's; every other note belongs to whoever wrote it.
    for (const [k, v] of Object.entries(live.notes ?? {})) if (!/^[gtn]-/.test(k)) result.notes[k] ??= v
    return result
  }
}
