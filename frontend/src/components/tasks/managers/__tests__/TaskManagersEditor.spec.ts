// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import EventMemberPicker from '@/components/events/EventMemberPicker.vue'
import TaskManagersEditor from '@/components/tasks/managers/TaskManagersEditor.vue'

import i18n from '@/locales/i18n'

/** Adding several people in a row: the field stays usable, the changes wait their turn. */

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('@/composables/useDialog', () => ({ useDialog: () => ({ confirmDestructive: vi.fn() }) }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn() } }))

const member = (id: string, name: string) => ({ user_id: id, name, email: `${id}@example.org` })
const ben = member('ben', 'Ben')
const mira = member('mira', 'Mira')

async function open() {
  const w = mount(TaskManagersEditor, {
    props: { taskId: 't1', eventId: 'e1', managers: [], reload: vi.fn(async () => {}) },
    global: { plugins: [i18n], stubs: { EventMemberPicker: true } },
  })
  await flushPromises()
  return { w, picker: w.getComponent(EventMemberPicker) }
}

beforeEach(() => {
  i18n.global.locale.value = 'en'
  vi.clearAllMocks()
  api.get.mockImplementation(({ url }: { url: string }) =>
    Promise.resolve({ data: url.endsWith('/members') ? [ben, mira] : [] }),
  )
})

describe('TaskManagersEditor', () => {
  it('keeps the search field usable while someone is being added', async () => {
    let saved = () => {}
    api.post.mockImplementationOnce(() => new Promise<void>((resolve) => (saved = resolve)))
    api.post.mockResolvedValue({})
    const { w, picker } = await open()

    picker.vm.$emit('pick', ben)
    await flushPromises()
    expect(picker.props('disabled')).toBeFalsy()
    expect(picker.props('unavailable')).toHaveProperty('ben')

    // The next one waits for the first to be saved, and is not lost.
    picker.vm.$emit('pick', mira)
    await flushPromises()
    expect(api.post).toHaveBeenCalledTimes(1)
    saved()
    await flushPromises()
    expect(api.post.mock.calls.map(([call]) => call.body.user_id)).toEqual(['ben', 'mira'])
    expect(w.props('reload')).toHaveBeenCalledTimes(2)
  })

  it('goes on with the next one after a refusal', async () => {
    api.post.mockRejectedValueOnce(new Error('refused')).mockResolvedValue({})
    const { picker } = await open()
    picker.vm.$emit('pick', ben)
    picker.vm.$emit('pick', mira)
    await flushPromises()
    expect(api.post).toHaveBeenCalledTimes(2)
  })
})
