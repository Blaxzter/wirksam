// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ScreenshotLightbox from '@/components/landing/ScreenshotLightbox.vue'

import type { ScreenshotItem } from '@/composables/useScreenshotSource'

import i18n from '@/locales/i18n'

/**
 * The full-screen viewer covers the whole screen, so a click beside the picture
 * lands on the dialog itself and has to close it by hand; one on the picture,
 * its caption or a button must not.
 */
const ITEMS: ScreenshotItem[] = [
  { name: 'tasks-phone', alt: 'The task list', caption: 'Everyone sees the plan', phone: true },
  { name: '', alt: 'From the changelog', src: '/changelog/help.png' },
]

let wrapper: ReturnType<typeof mountViewer> | undefined

function mountViewer(index: number | null = 0) {
  return mount(ScreenshotLightbox, {
    attachTo: document.body,
    global: { plugins: [i18n] },
    props: {
      items: ITEMS,
      index,
      'onUpdate:index': (value: number | null) => wrapper!.setProps({ index: value }),
    },
  })
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
const click = async (selector: string) => {
  document
    .querySelector(selector)!
    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await flushPromises()
}

beforeEach(async () => {
  i18n.global.locale.value = 'en'
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  wrapper = mountViewer()
  await flushPromises()
})

afterEach(() => {
  wrapper?.unmount()
  vi.unstubAllGlobals()
})

describe('ScreenshotLightbox', () => {
  it('stays open on a click on the picture, its caption or an arrow', async () => {
    await click('[role="dialog"] img')
    await click('[role="dialog"] figcaption')
    await click('[aria-label="Next screenshot"]')
    expect(wrapper!.props('index')).toBe(1)
  })

  it.each(['[role="dialog"]', '[role="dialog"] figure', '[role="dialog"] figure > div'])(
    'closes on a click beside the picture (%s)',
    async (selector) => {
      await click(selector)
      expect(wrapper!.props('index')).toBeNull()
    },
  )

  it('keeps the shape of a phone capture, and shows a picture with its own address', async () => {
    const img = () => dialog()!.querySelector('img')!
    expect(img().getAttribute('src')).toBe('/screenshots/en/tasks-phone-light.png')
    expect(img().getAttribute('height')).toBe('1688')

    await wrapper!.setProps({ index: 1 })
    expect(img().getAttribute('src')).toBe('/changelog/help.png')
    expect(img().hasAttribute('height')).toBe(false)
  })
})
