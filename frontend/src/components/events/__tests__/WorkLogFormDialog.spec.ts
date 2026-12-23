// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import WorkLogFormDialog from '@/components/events/WorkLogFormDialog.vue'

import type { WorkLogRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/** Hours added by hand: every field says for itself what it still needs. */

const api = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

const passthrough = { template: '<div><slot /></div>' }
const dialogStub = { props: ['open'], template: '<div v-if="open"><slot /></div>' }

async function openForm(props: { userId?: string; entry?: WorkLogRead } = {}) {
  const w = mount(WorkLogFormDialog, {
    props: { open: false, eventId: 'e1', members: [], ...props },
    attachTo: document.body,
    global: {
      plugins: [i18n],
      stubs: {
        ResponsiveDialog: dialogStub,
        ResponsiveDialogContent: passthrough,
        ResponsiveDialogHeader: passthrough,
        ResponsiveDialogTitle: passthrough,
        ResponsiveDialogDescription: passthrough,
        ResponsiveDialogBody: passthrough,
        ResponsiveDialogFooter: passthrough,
      },
    },
  })
  await w.setProps({ open: true })
  return w
}

async function save(w: Awaited<ReturnType<typeof openForm>>) {
  await w.get('[data-testid="btn-save-work-log"]').trigger('click')
  await flushPromises()
}

const entry = {
  id: 'w1',
  user_id: 'u1',
  date: '2027-07-01',
  minutes: 90,
  description: 'Chairs',
} as WorkLogRead

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
  api.post.mockResolvedValue({})
  api.patch.mockResolvedValue({})
})
afterEach(() => {
  i18n.global.locale.value = 'en'
})

describe('WorkLogFormDialog', () => {
  it('marks each field that is missing and goes to the first', async () => {
    const w = await openForm()
    expect(w.find('[aria-invalid="true"]').exists()).toBe(false)
    await save(w)

    expect(api.post).not.toHaveBeenCalled()
    expect(w.find('#work-log-member-error').exists()).toBe(true)
    expect(w.find('#work-log-date-error').exists()).toBe(false)
    expect(w.find('#work-log-hours-error').exists()).toBe(true)
    expect(w.find('#work-log-note-error').exists()).toBe(true)
    expect(document.activeElement?.id).toBe('work-log-member')
  })

  it('takes the hours with a comma, up to a day', async () => {
    const w = await openForm({ userId: 'u1' })
    await w.get('#work-log-note').setValue('Chairs')
    await w.get('#work-log-hours').setValue('25')
    await save(w)
    expect(w.get('#work-log-hours-error').text()).toContain('24')

    await w.get('#work-log-hours').setValue('1,5')
    expect(w.find('#work-log-hours-error').exists()).toBe(false)
    await save(w)
    expect(api.post.mock.calls[0]![0].body).toMatchObject({ user_id: 'u1', minutes: 90 })
    expect(w.emitted('saved')).toHaveLength(1)
  })

  it('writes hours the way the language does', async () => {
    i18n.global.locale.value = 'de'
    const w = await openForm({ entry })
    const hours = w.get<HTMLInputElement>('#work-log-hours')
    expect(hours.element.value).toBe('1,5')
    expect(hours.attributes('placeholder')).toBe('1,5')
    await save(w)
    expect(api.patch.mock.calls[0]![0].body.minutes).toBe(90)
  })
})
