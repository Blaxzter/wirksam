// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import { useDialogStore } from '@/stores/dialog'

import { useUnsavedChanges } from '@/composables/useUnsavedChanges'

import i18n from '@/locales/i18n'

const { isAuthenticated } = vi.hoisted(() => ({ isAuthenticated: { value: true } }))
vi.mock('@/composables/useAuth', () => ({ useAuth: () => ({ isAuthenticated }) }))

const dirty = ref(false)
const page = { template: '<div />' }

async function mountForm(options?: Parameters<typeof useUnsavedChanges>[1]) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/form', component: page },
      { path: '/old', redirect: '/other' },
      { path: '/other', component: page },
      { path: '/event/:id/:section', component: page },
      { path: '/old-event/:id', redirect: (to) => `/event/${String(to.params.id)}/people` },
    ],
  })
  await router.push('/form')
  let api!: ReturnType<typeof useUnsavedChanges>
  const wrapper = mount(
    defineComponent({
      setup() {
        api = useUnsavedChanges(() => dirty.value, options)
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

  it('gives the focus back to the button of the menu the link was in', async () => {
    const { wrapper, confirmLeave } = await mountForm()
    const store = useDialogStore()
    document.body.innerHTML =
      '<button id="account">Account</button><div role="menu" aria-labelledby="account"><a href="#">Tasks</a></div>'
    document.querySelector('a')!.focus()

    void confirmLeave()
    await flushPromises()
    // The menu is gone by the time the question is answered.
    document.querySelector('[role="menu"]')!.remove()
    store.dialog.focusInstead?.()
    expect(document.activeElement?.id).toBe('account')
    store.close()

    document.body.innerHTML = '<a href="#">Tasks</a>'
    document.querySelector('a')!.focus()
    void confirmLeave()
    await flushPromises()
    expect(store.dialog.focusInstead).toBeUndefined()
    store.close()
    document.body.innerHTML = ''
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

  describe('with a form that outlives some moves', () => {
    /** One event's pages share the form, another event's do not. */
    async function mountEventForm() {
      const form = await mountForm({ keeps: (to, from) => to.params.id === from.params.id })
      dirty.value = false
      await form.router.push('/event/e1/details')
      dirty.value = true
      return form
    }

    it('does not ask about those, by whichever address', async () => {
      const { router, wrapper } = await mountEventForm()

      await router.push('/event/e1/people')
      expect(router.currentRoute.value.path).toBe('/event/e1/people')
      await router.push('/event/e1/details')
      await router.push('/old-event/e1')
      expect(router.currentRoute.value.path).toBe('/event/e1/people')

      expect(useDialogStore().dialog.isOpen).toBe(false)
      wrapper.unmount()
    })

    it.each(['/event/e2/details', '/other'])('asks before %s', async (target) => {
      const { router, wrapper } = await mountEventForm()
      const store = useDialogStore()
      await router.push('/event/e1/people')

      const leaving = router.push(target)
      await flushPromises()
      expect(store.dialog.isOpen).toBe(true)
      store.close()
      await leaving

      expect(router.currentRoute.value.path).toBe('/event/e1/people')
      wrapper.unmount()
    })

    it('still has the browser ask before a reload', async () => {
      const { wrapper } = await mountEventForm()
      expect(leaveTheTab()).toBe(true)
      wrapper.unmount()
    })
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
