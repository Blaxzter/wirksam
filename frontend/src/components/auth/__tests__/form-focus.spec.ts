// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import { refocusSubmit } from '@/components/auth/form-focus'

function mountForm() {
  document.body.innerHTML = `
    <form><input id="email" /><button type="button">Show</button><button type="submit">Go</button></form>`
  return document.querySelector('form')!
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('refocusSubmit', () => {
  it('gives focus back to the submit button when it was lost', async () => {
    await refocusSubmit(mountForm())
    expect(document.activeElement?.textContent).toBe('Go')
  })

  it('leaves focus in a field somebody submitted from', async () => {
    const form = mountForm()
    document.getElementById('email')!.focus()
    await refocusSubmit(form)
    expect(document.activeElement?.id).toBe('email')
  })

  it('does nothing once the form is gone', async () => {
    await refocusSubmit(null)
    expect(document.activeElement).toBe(document.body)
  })
})
