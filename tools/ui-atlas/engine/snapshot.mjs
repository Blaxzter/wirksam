/**
 * Runs INSIDE the page (`page.evaluate`) and freezes what the visitor sees into plain markup: no
 * script, form state written into attributes, every `<canvas>` turned into a picture, scroll
 * positions noted. Nothing here knows which app it is looking at.
 *
 * `strip`: selectors of things that ship in no build (dev tools, inspectors).
 */
export function snapshot(strip) {
  for (const sel of strip) for (const el of document.querySelectorAll(sel)) el.remove()

  // Form state lives in properties; markup only knows attributes.
  for (const el of document.querySelectorAll('input')) {
    if (el.type === 'checkbox' || el.type === 'radio') el.toggleAttribute('checked', el.checked)
    else if (el.type !== 'file' && el.type !== 'password') el.setAttribute('value', el.value)
  }
  for (const el of document.querySelectorAll('textarea')) el.textContent = el.value
  for (const el of document.querySelectorAll('select')) {
    for (const option of el.options) option.toggleAttribute('selected', option.selected)
  }

  const canvases = []
  for (const canvas of document.querySelectorAll('canvas')) {
    const box = canvas.getBoundingClientRect()
    const img = document.createElement('img')
    for (const a of canvas.attributes) {
      if (a.name !== 'width' && a.name !== 'height') img.setAttribute(a.name, a.value)
    }
    img.setAttribute('alt', '')
    const style = img.getAttribute('style') || ''
    img.setAttribute('style', `${style};width:${box.width}px;height:${box.height}px`)
    try {
      const data = canvas.toDataURL('image/png')
      if (data.length > 100) {
        img.setAttribute('data-atlas-canvas', String(canvases.length))
        canvases.push(data)
      }
    } catch {
      // Tainted by another origin: an empty box of the right size stays.
    }
    canvas.replaceWith(img)
  }

  for (const el of document.querySelectorAll('body *')) {
    if (el.scrollTop > 0 || el.scrollLeft > 0) {
      el.setAttribute('data-atlas-scroll', `${el.scrollTop},${el.scrollLeft}`)
    }
  }

  const body = document.body.cloneNode(true)
  for (const el of body.querySelectorAll('script,noscript,template,link,meta,style')) el.remove()
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_COMMENT)
  const comments = []
  while (walker.nextNode()) comments.push(walker.currentNode)
  for (const comment of comments) comment.remove()
  for (const el of body.querySelectorAll('*')) {
    for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name)
  }

  // Stylesheets in cascade order. The source text where there is one (exact), the parsed rules where
  // a library inserted them. `unused`: selectors that load a file but match nothing here, such as
  // the 500 flags of an icon set, so that nobody downloads them all.
  const sheets = []
  const matches = (selector) => {
    try {
      return document.querySelector(selector.replace(/::[\w-]+(\([^)]*\))?/g, '') || '*') !== null
    } catch {
      return true
    }
  }
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    let rules
    try {
      rules = [...sheet.cssRules]
    } catch {
      continue
    }
    const node = sheet.ownerNode
    const source = node?.tagName === 'STYLE' ? node.textContent.trim() : ''
    const text = source || rules.map((rule) => rule.cssText).join('\n')
    if (!text) continue
    const unused = rules
      .filter((r) => r.selectorText && /url\((?!["']?(data:|#))/.test(r.cssText))
      .filter((r) => !matches(r.selectorText))
      .map((r) => r.selectorText)
    const id = node?.dataset?.viteDevId || sheet.href || ''
    // A CSS-in-JS library adds one <style> per rule; neighbours without a name become one sheet.
    const last = sheets.at(-1)
    if (!id && last && !last.id) {
      last.text += `\n${text}`
      last.unused.push(...unused)
    } else sheets.push({ id, href: sheet.href || '', text, unused })
  }

  const root = document.documentElement
  return {
    url: location.href,
    title: document.title,
    width: window.innerWidth,
    height: window.innerHeight,
    lang: root.lang || 'en',
    htmlClass: root.className,
    htmlStyle: root.getAttribute('style') || '',
    htmlData: [...root.attributes].filter((a) => a.name.startsWith('data-')).map((a) => [a.name, a.value]),
    bodyClass: document.body.className,
    bodyStyle: document.body.getAttribute('style') || '',
    markup: body.innerHTML,
    sheets,
    canvases,
  }
}
