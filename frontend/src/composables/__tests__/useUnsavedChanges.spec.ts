// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { useUnsavedChanges } from '@/composables/useUnsavedChanges'
import { useDialogStore } from '@/stores/dialog'

import i18n from '@/locales/i18n'

const { isAuthenticated } = vi.hoisted(() => ({ isAuthenticated: { value: true } }))
vi.mock('@/composables/useAuth', () => ({ useAuth: () => ({ isAuthenticated }) }))

const dirty = ref(false)
const page = { template: '<div />' }

async function mountForm() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/form', component: page },
      { path: '/old', redirect: '/other' },
      { path: '/other', component: page },
    ],
  })
  await router.push('/form')
  let api!: ReturnType<typeof useUnsavedChanges>
  const wrapper = mount(
    defineComponent({
      setup() {
        api = useUnsavedChanges(() => dirty.value)
        return () => h('div')
      },
    }),
    { global: { plugins: [i18n, router] } },
  )
  return { router, wrapper, confirmLeave: () => api.confirmLeave() }
}

function leaveTheTab() {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

beforeEach(() => {
  setActivePinia(createPinia())
  i18n.global.locale.value = 'en'
  isAuthenticated.value = true
  dirty.value = true
})

afterEach(() => {
  dirty.value = false
})

describe('useUnsavedChanges', () => {
  it('leaves a clean form without a question', async () => {
    dirty.value = false
    const { router, wrapper, confirmLeave } = await mountForm()

    expect(leaveTheTab()).toBe(false)
    await expect(confirmLeave()).resolves.toBe(true)
    await router.push('/other')

    expect(router.currentRoute.value.path).toBe('/other')
    expect(useDialogStore().dialog.isOpen).toBe(false)
    wrapper.unmount()
  })

  it('asks before another page opens, and stays on a no', async () => {
    const { router, wrapper } = await mountForm()
    const store = useDialogStore()

    const leaving = router.push('/other')
    await flushPromises()
    expect(store.dialog).toMatchObject({ isOpen: true, title: 'Discard your changes?' })
    store.close()
    await leaving

    expect(router.currentRoute.value.path).toBe('/form')
    wrapper.unmount()
  })

  it('goes on a yes, and asks again the next time', async () => {
    const { router, wrapper } = await mountForm()
    const store = useDialogStore()

    const leaving = router.push('/other')
    await flushPromises()
    store.dialog.onConfirm?.()
    await leaving
    expect(router.currentRoute.value.path).toBe('/other')

    void router.push('/form')
    await flushPromises()
    expect(store.dialog.isOpen).toBe(true)
    wrapper.unmount()
  })

  it('does not ask about a new query on the same page', async () => {
    const { router, wrapper } = await mountForm()

    await router.push('/form?tab=people')

    expect(router.currentRoute.value.query.tab).toBe('people')
    expect(useDialogStore().dialog.isOpen).toBe(false)
    wrapper.unmount()
  })

  it('does not hold up someone who has signed out', async () => {
    const { router, wrapper } = await mountForm()

    isAuthenticated.value = false
    await router.push('/other')

    expect(router.currentRoute.value.path).toBe('/other')
    wrapper.unmount()
  })

  it('has the browser ask before the tab closes, and stops with the form', async () => {
    const { router, wrapper } = await mountForm()
    expect(leaveTheTab()).toBe(true)

    wrapper.unmount()

    expect(leaveTheTab()).toBe(false)
    await router.push('/other')
    expect(router.currentRoute.value.path).toBe('/other')
  })
})
