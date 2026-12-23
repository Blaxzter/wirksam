// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import type { Component } from 'vue'

import { AxiosError, type AxiosResponse } from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import i18n from '@/locales/i18n'
import PrintEventView from '@/views/print/PrintEventView.vue'
import PrintTaskView from '@/views/print/PrintTaskView.vue'

/**
 * An old print link leads to a sentence and the way back, like the page of a
 * list that is gone. Any other failure stays the error page's, which can retry.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('vue-router', async (original) => ({
  ...(await original<typeof import('vue-router')>()),
  useRoute: () => ({ params: { taskId: 'gone', eventId: 'gone' }, query: {} }),
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: { time_format: 'h24' } }) }))

function refusal(status: number) {
  return new AxiosError('refused', undefined, undefined, undefined, {
    status,
    data: {},
  } as AxiosResponse)
}

async function open(view: Component, status: number) {
  api.get.mockRejectedValue(refusal(status))
  const errors: unknown[] = []
  const w = mount(view, {
    global: { plugins: [i18n], config: { errorHandler: (e) => void errors.push(e) } },
  })
  await flushPromises()
  return { w, errors }
}

beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
})

describe.each([
  ['task', PrintTaskView, 'print-task-missing'],
  ['event', PrintEventView, 'print-event-missing'],
] as const)('the sheet of a %s that is gone', (_name, view, testid) => {
  it('says so and keeps the way back', async () => {
    const { w, errors } = await open(view, 404)
    expect(w.find(`[data-testid="${testid}"]`).exists()).toBe(true)
    expect(w.find('[data-testid="print-back"]').exists()).toBe(true)
    expect(w.text()).not.toContain('Display options')
    expect(errors).toEqual([])
  })

  it('leaves any other error to the error page', async () => {
    const { w, errors } = await open(view, 500)
    expect(w.find(`[data-testid="${testid}"]`).exists()).toBe(false)
    expect(errors).toHaveLength(1)
  })
})
