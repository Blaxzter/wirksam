// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import { firstCheckbox, focusIsLost } from '@/lib/focus'

describe('firstCheckbox', () => {
  it('finds the first checkbox that can be ticked', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <button role="checkbox" disabled data-id="header"></button>
      <button role="checkbox" data-id="row-1"></button>
      <button role="checkbox" data-id="row-2"></button>`
    expect(firstCheckbox(root)?.dataset.id).toBe('row-1')
  })

  it('finds nothing without a root or a checkbox', () => {
    expect(firstCheckbox(undefined)).toBeNull()
    expect(firstCheckbox(document.createElement('div'))).toBeNull()
  })
})

describe('focusIsLost', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  function focus(html: string, id: string) {
    document.body.innerHTML = html
    document.getElementById(id)?.focus()
  }

  it('is lost on the page itself', () => {
    expect(focusIsLost()).toBe(true)
  })

  it('is not lost on a control, in an open dialog either', () => {
    focus('<button id="b">Go</button>', 'b')
    expect(focusIsLost()).toBe(false)
    focus('<div role="dialog" data-state="open"><button id="b">Go</button></div>', 'b')
    expect(focusIsLost()).toBe(false)
  })

  it('is lost in a closing dialog, on a dialog panel and on a hidden control', () => {
    focus('<div role="dialog" data-state="closed"><button id="b">Go</button></div>', 'b')
    expect(focusIsLost()).toBe(true)
    focus('<div id="d" role="dialog" data-state="open" tabindex="-1"></div>', 'd')
    expect(focusIsLost()).toBe(true)
    focus('<button id="b">Go</button>', 'b')
    document.getElementById('b')!.checkVisibility = () => false
    expect(focusIsLost()).toBe(true)
  })
})
