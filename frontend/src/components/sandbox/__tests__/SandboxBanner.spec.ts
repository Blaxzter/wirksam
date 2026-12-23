// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import SandboxBanner from '@/components/sandbox/SandboxBanner.vue'

import i18n from '@/locales/i18n'
import { TOUR_STOP_EVENT } from '@/tour/offer'

/** The bar stays in reach during the tour, and its question has to be answerable. */

const { confirm, exit } = vi.hoisted(() => ({ confirm: vi.fn(), exit: vi.fn() }))

vi.mock('@/stores/dialog', () => ({ useDialogStore: () => ({ confirm }) }))
vi.mock('@/stores/sandbox', () => ({
  useSandboxStore: () => ({
    isSandbox: true,
    role: 'manager',
    expiresAt: null,
    exiting: false,
    exit,
  }),
}))

const stopTour = vi.fn()

function pressExit() {
  const wrapper = mount(SandboxBanner, {
    global: {
      plugins: [i18n],
      stubs: { HintTooltip: { template: '<div><slot /></div>' } },
    },
  })
  return wrapper.get('[data-testid="btn-sandbox-exit"]').trigger('click')
}

beforeEach(() => {
  vi.clearAllMocks()
  window.addEventListener(TOUR_STOP_EVENT, stopTour)
})

afterEach(() => window.removeEventListener(TOUR_STOP_EVENT, stopTour))

describe('SandboxBanner: leaving the demo', () => {
  it('puts the tour away before it asks', async () => {
    confirm.mockResolvedValue(true)
    await pressExit()
    await flushPromises()

    expect(stopTour).toHaveBeenCalledOnce()
    expect(stopTour.mock.invocationCallOrder[0]).toBeLessThan(confirm.mock.invocationCallOrder[0])
    expect(exit).toHaveBeenCalledOnce()
  })

  it('stays when the answer is no', async () => {
    confirm.mockResolvedValue(false)
    await pressExit()
    await flushPromises()

    expect(exit).not.toHaveBeenCalled()
  })
})
