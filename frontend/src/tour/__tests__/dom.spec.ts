// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

import { letFocusIntoPopover } from '@/tour/dom'

describe('letFocusIntoPopover', () => {
  it('hides from a modal that focus goes into the popover, and only that', () => {
    // A reka-ui dialog listens on `document` and pulls focus back from there.
    // jsdom does not play that out, so the spy stands in for the dialog.
    document.body.innerHTML = `
      <div class="driver-popover"><button id="next">Next</button></div>
      <button id="inside">Book</button><button id="outside">Menu</button>`
    const el = (id: string) => document.getElementById(id)!
    const dialogSees = vi.fn()
    document.addEventListener('focusin', dialogSees)
    document.addEventListener('focusout', dialogSees)

    el('inside').focus()
    dialogSees.mockClear()
    const stop = letFocusIntoPopover()

    el('next').focus()
    expect(dialogSees).not.toHaveBeenCalled()

    // Anywhere else is still the dialog's business.
    el('outside').focus()
    expect(dialogSees).toHaveBeenCalled()

    stop()
    dialogSees.mockClear()
    el('next').focus()
    expect(dialogSees).toHaveBeenCalled()

    document.removeEventListener('focusin', dialogSees)
    document.removeEventListener('focusout', dialogSees)
  })
})
