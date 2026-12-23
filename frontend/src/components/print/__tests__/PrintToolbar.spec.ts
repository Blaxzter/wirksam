// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import PrintToolbar from '@/components/print/PrintToolbar.vue'

import i18n from '@/locales/i18n'

/**
 * A print page has no menu and no logo, and an installed app no browser
 * buttons, so the toolbar always carries the way back. Beside the sheet it
 * shows the options at once; as a phone's bar it keeps them closed, and only
 * what has to be seen (a list that is not open) stands in the bar itself.
 */

const router = vi.hoisted(() => ({ back: vi.fn(), push: vi.fn() }))
vi.mock('vue-router', async (original) => ({
  ...(await original<typeof import('vue-router')>()),
  useRouter: () => router,
}))
const asBar = ref(false)
vi.mock('@vueuse/core', async (original) => ({
  ...(await original<typeof import('@vueuse/core')>()),
  useMediaQuery: () => asBar,
}))

const passthrough = { template: '<div><slot /></div>' }
const dialogStub = { props: ['open'], template: '<div v-if="open"><slot /></div>' }
const backTo = { name: 'event-print' }

function mountToolbar(props: { hasOptions?: boolean; disabled?: boolean } = {}) {
  return mount(PrintToolbar, {
    props: { backTo, ...props },
    slots: { default: '<i data-testid="option" />', status: '<i data-testid="status" />' },
    attachTo: document.body,
    global: {
      plugins: [i18n],
      stubs: {
        ResponsiveDialog: dialogStub,
        ResponsiveDialogContent: passthrough,
        ResponsiveDialogHeader: passthrough,
        ResponsiveDialogTitle: passthrough,
        ResponsiveDialogBody: passthrough,
      },
    },
  })
}

const printButton = (w: ReturnType<typeof mountToolbar>) =>
  w.findAll('button').find((b) => b.text() === 'Print')!

beforeEach(() => {
  vi.clearAllMocks()
  asBar.value = false
  document.body.innerHTML = ''
  window.history.replaceState(null, '')
})

describe('PrintToolbar', () => {
  it.each([false, true])('goes back to where the person came from (bar: %s)', async (bar) => {
    asBar.value = bar
    window.history.replaceState({ back: '/app/tasks' }, '')
    await mountToolbar().get('[data-testid="print-back"]').trigger('click')
    expect(router.back).toHaveBeenCalledOnce()
    expect(router.push).not.toHaveBeenCalled()
  })

  it('goes to the page the sheet belongs to when it was opened on its own', async () => {
    await mountToolbar().get('[data-testid="print-back"]').trigger('click')
    expect(router.back).not.toHaveBeenCalled()
    expect(router.push).toHaveBeenCalledWith(backTo)
  })

  it('shows the options beside the sheet at once', () => {
    const w = mountToolbar()
    expect(w.find('[data-testid="option"]').exists()).toBe(true)
    expect(w.text()).toContain('Display options')
  })

  it('keeps the options closed in the bar until they are wanted', async () => {
    asBar.value = true
    const w = mountToolbar()
    expect(w.find('[data-testid="option"]').exists()).toBe(false)
    expect(w.find('[data-testid="status"]').exists()).toBe(true)
    await w.get('[data-testid="print-options"]').trigger('click')
    expect(w.find('[data-testid="option"]').exists()).toBe(true)
  })

  it.each([false, true])('names no options where a sheet has none (bar: %s)', (bar) => {
    asBar.value = bar
    const w = mountToolbar({ hasOptions: false })
    expect(w.text()).not.toContain('Display options')
    expect(w.find('[data-testid="option"]').exists()).toBe(false)
    expect(w.find('[data-testid="print-options"]').exists()).toBe(false)
  })

  it('prints, and takes focus there on request', async () => {
    const w = mountToolbar()
    await printButton(w).trigger('click')
    expect(w.emitted('print')).toHaveLength(1)
    await (w.vm as unknown as { focusPrint: () => Promise<void> }).focusPrint()
    expect(document.activeElement).toBe(printButton(w).element)
    await w.setProps({ disabled: true })
    await flushPromises()
    expect((printButton(w).element as HTMLButtonElement).disabled).toBe(true)
  })
})
