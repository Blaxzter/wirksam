// @vitest-environment jsdom
import { type VueWrapper, flushPromises, mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import SharedListLinkBox from '@/components/shared-lists/SharedListLinkBox.vue'

import i18n from '@/locales/i18n'

import { listDetail, stubMatchMedia } from './fixtures'

/**
 * The link in a list's details: copying it is the main button, except on a
 * phone, whose share sheet takes that place and falls back to copying.
 */

const mounted: VueWrapper[] = []

function mountBox() {
  const w = mount(SharedListLinkBox, {
    props: { list: listDetail('a'), copied: false },
    global: { plugins: [i18n] },
  })
  mounted.push(w)
  return w
}

function setShare(share: unknown) {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})

afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  setShare(undefined)
})

describe('SharedListLinkBox', () => {
  it('copies on a computer, which has no share button', async () => {
    stubMatchMedia(() => false)
    setShare(vi.fn())
    const w = mountBox()
    expect(w.find('[data-testid="shared-list-link-share"]').exists()).toBe(false)
    await w.get('[data-testid="shared-list-link-copy"]').trigger('click')
    expect(w.emitted('copy')).toHaveLength(1)
  })

  it('shares the link on a phone, and copies it where that fails', async () => {
    stubMatchMedia(() => true)
    const share = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('no'))
    setShare(share)
    const w = mountBox()

    await w.get('[data-testid="shared-list-link-share"]').trigger('click')
    await flushPromises()
    expect(share).toHaveBeenCalledWith({
      title: 'List a',
      url: w.get('[data-testid="shared-list-url"]').text(),
    })
    expect(w.emitted('copy')).toBeUndefined()

    await w.get('[data-testid="shared-list-link-share"]').trigger('click')
    await flushPromises()
    expect(w.emitted('copy')).toHaveLength(1)
  })
})
