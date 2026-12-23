// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it } from 'vitest'

import DeleteConfirmationDialog from '@/components/tasks/DeleteConfirmationDialog.vue'

import i18n from '@/locales/i18n'

const passthrough = { template: '<div><slot /></div>' }

function mountDialog(props: Record<string, unknown> = {}) {
  return mount(DeleteConfirmationDialog, {
    props: { open: true, message: 'This cannot be undone.', ...props },
    global: {
      plugins: [i18n],
      stubs: {
        ResponsiveDialog: passthrough,
        ResponsiveDialogContent: passthrough,
        ResponsiveDialogHeader: passthrough,
        ResponsiveDialogTitle: { template: '<h2><slot /></h2>' },
        ResponsiveDialogDescription: passthrough,
        ResponsiveDialogBody: passthrough,
        ResponsiveDialogFooter: passthrough,
      },
    },
  })
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
})

describe('DeleteConfirmationDialog', () => {
  it('names what goes, and says "Delete" on the button', async () => {
    const w = mountDialog({ title: 'Delete the shift on Sat, Jul 18?', bookingCount: 0 })
    expect(w.find('h2').text()).toBe('Delete the shift on Sat, Jul 18?')
    const confirm = w.find('[data-testid="btn-confirm-delete"]')
    expect(confirm.text()).toBe('Delete')
    await confirm.trigger('click')
    expect(w.emitted('confirm')).toHaveLength(1)
  })

  it('asks for a reason only where someone is or may be booked', () => {
    expect(mountDialog({ bookingCount: 0 }).find('textarea').exists()).toBe(false)
    expect(mountDialog().text()).toContain('Any active bookings will be cancelled')
    const w = mountDialog({ bookingCount: 1 })
    expect(w.text()).toContain('This cancels 1 booking.')
    expect(w.find('label').attributes('for')).toBe(w.find('textarea').attributes('id'))
    expect(mountDialog({ bookingCount: 3 }).text()).toContain('This cancels 3 bookings.')
  })
})
