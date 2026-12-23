// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'

import { parseDate } from '@internationalized/date'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import EventEditForm from '@/components/events/EventEditForm.vue'

import type { EventRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * Status and visibility are what let a copied event, which starts as a draft,
 * go out at all: nothing else on screen sets them.
 */

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), post: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({
  useAuthenticatedClient: () => api,
}))
const dialog = vi.hoisted(() => ({ confirm: vi.fn() }))
vi.mock('@/composables/useDialog', () => ({ useDialog: () => dialog }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

const EVENT = {
  id: 'e1',
  name: 'Summer festival',
  description: null,
  start_date: '2027-07-01',
  end_date: '2027-07-03',
  timezone: 'Europe/Berlin',
  status: 'draft',
  visibility: 'private',
} as unknown as EventRead

const stub = { template: '<div />' }
/** Shows its date and its bounds, and hands a chosen one back. */
const DateStub = defineComponent({
  name: 'DatePicker',
  props: ['modelValue', 'minValue', 'maxValue'],
  emits: ['update:modelValue'],
  template: '<button type="button">{{ modelValue }}</button>',
})

async function mountForm(
  event: EventRead = EVENT,
  bounds: { earliest_start: string | null; latest_end: string | null } = {
    earliest_start: null,
    latest_end: null,
  },
) {
  api.get.mockResolvedValue({ data: bounds })
  api.patch.mockResolvedValue({ data: event })
  const wrapper = mount(EventEditForm, {
    props: { event, eventId: event.id, tasks: [] },
    attachTo: document.body,
    global: {
      plugins: [i18n],
      stubs: { DatePicker: DateStub, TimePicker: stub, EventTimezonePicker: stub },
    },
  })
  await flushPromises()
  return wrapper
}

const card = (w: Awaited<ReturnType<typeof mountForm>>, testid: string) =>
  w.get(`[data-testid="${testid}"]`)

const isDirty = (w: Awaited<ReturnType<typeof mountForm>>) =>
  (w.vm as unknown as { dirty: boolean }).dirty

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

describe('EventEditForm', () => {
  it('starts on the status and visibility the event has', async () => {
    const w = await mountForm()
    expect(card(w, 'btn-event-status-draft').attributes('aria-pressed')).toBe('true')
    expect(card(w, 'btn-visibility-private').attributes('aria-pressed')).toBe('true')
  })

  it('sends the chosen status and visibility when saving', async () => {
    const w = await mountForm()
    await card(w, 'btn-event-status-published').trigger('click')
    await card(w, 'btn-visibility-public').trigger('click')
    await w.get('form').trigger('submit')
    await flushPromises()

    expect(api.patch).toHaveBeenCalledOnce()
    expect(api.patch.mock.calls[0][0].body).toMatchObject({
      status: 'published',
      visibility: 'public',
    })
  })

  it('warns that a public event stays hidden until it is published', async () => {
    const w = await mountForm()
    expect(w.find('[data-testid="public-unpublished-note"]').exists()).toBe(false)

    await card(w, 'btn-visibility-public').trigger('click')
    expect(w.find('[data-testid="public-unpublished-note"]').exists()).toBe(true)

    await card(w, 'btn-event-status-published').trigger('click')
    expect(w.find('[data-testid="public-unpublished-note"]').exists()).toBe(false)
  })

  it('saves a window that runs past midnight (#85)', async () => {
    const w = await mountForm({
      ...EVENT,
      default_start_time: '18:00:00',
      default_end_time: '02:00:00',
    } as EventRead)
    await w.get('form').trigger('submit')
    await flushPromises()

    expect(api.patch).toHaveBeenCalledOnce()
    expect(api.patch.mock.calls[0][0].body).toMatchObject({
      default_start_time: '18:00:00',
      default_end_time: '02:00:00',
    })
  })

  it('refuses a window that starts where it ends', async () => {
    const w = await mountForm({
      ...EVENT,
      default_start_time: '18:00:00',
      default_end_time: '18:00:00',
    } as EventRead)
    await w.get('form').trigger('submit')
    await flushPromises()

    expect(api.patch).not.toHaveBeenCalled()
    expect(w.text()).toContain(i18n.global.t('duties.events.fields.defaultTimesInvalid'))
  })

  it('asks for the other time when only one is set', async () => {
    const w = await mountForm({ ...EVENT, default_start_time: '18:00:00' } as EventRead)
    expect(w.text()).not.toContain(i18n.global.t('duties.events.fields.defaultTimesPartial'))
    await w.get('form').trigger('submit')
    await flushPromises()

    expect(api.patch).not.toHaveBeenCalled()
    expect(w.text()).toContain(i18n.global.t('duties.events.fields.defaultTimesPartial'))
  })

  it('says at the field that the name is missing, and goes there', async () => {
    const w = await mountForm()
    await w.get('#event-name').setValue('  ')
    await w.get('form').trigger('submit')
    await flushPromises()

    expect(api.patch).not.toHaveBeenCalled()
    expect(w.get('#event-name-error').text()).toBe(
      i18n.global.t('duties.events.fields.nameRequired'),
    )
    expect(document.activeElement?.id).toBe('event-name')
  })

  it('knows what is not saved yet, and puts it back on request', async () => {
    const w = await mountForm()
    expect(isDirty(w)).toBe(false)
    await w.get('#event-name').setValue('Autumn festival')
    expect(isDirty(w)).toBe(true)

    await w.get('[data-testid="btn-discard-event"]').trigger('click')
    expect(isDirty(w)).toBe(false)
    expect(w.get<HTMLInputElement>('#event-name').element.value).toBe('Summer festival')
  })

  it('follows dates that moved elsewhere, and keeps a name typed meanwhile', async () => {
    const w = await mountForm()
    await w.get('#event-name').setValue('Autumn festival')
    await w.setProps({
      event: { ...EVENT, start_date: '2027-07-08', end_date: '2027-07-10' } as EventRead,
    })
    const pickers = w.findAllComponents(DateStub)
    expect(pickers[0]!.text()).toBe('2027-07-08')
    expect(pickers[1]!.text()).toBe('2027-07-10')
    expect(w.get<HTMLInputElement>('#event-name').element.value).toBe('Autumn festival')
  })

  it('does not let the event start after its first task or end before its last', async () => {
    const w = await mountForm(EVENT, { earliest_start: '2027-07-01', latest_end: '2027-07-02' })
    const [start, end] = w.findAllComponents(DateStub)
    expect(String(start!.props('maxValue'))).toBe('2027-07-01')
    expect(String(end!.props('minValue'))).toBe('2027-07-02')
  })

  describe('moving the whole event', () => {
    async function chooseNewStart() {
      // Only an event with tasks has something to move.
      const w = await mountForm(EVENT, { earliest_start: '2027-07-01', latest_end: '2027-07-02' })
      w.findAllComponents(DateStub)[2]!.vm.$emit('update:modelValue', parseDate('2027-07-08'))
      await flushPromises()
      return w
    }

    it('shows where it would go, and asks before it moves anything', async () => {
      dialog.confirm.mockResolvedValue(false)
      const w = await chooseNewStart()
      expect(w.get('[data-testid="shift-preview"]').text()).toContain('Jul 8, 2027')
      expect(w.get('[data-testid="shift-preview"]').text()).toContain('Jul 10, 2027')

      await w.get('[data-testid="btn-shift-dates"]').trigger('click')
      await flushPromises()
      expect(dialog.confirm.mock.calls[0]![0].title).toContain('Summer festival')
      expect(api.post).not.toHaveBeenCalled()
    })

    it('says that everything moved once it has', async () => {
      dialog.confirm.mockResolvedValue(true)
      api.post.mockResolvedValue({ data: { ...EVENT, start_date: '2027-07-08' } })
      const w = await chooseNewStart()
      await w.get('[data-testid="btn-shift-dates"]').trigger('click')
      await flushPromises()

      expect(api.post).toHaveBeenCalledWith({
        url: '/events/e1/shift-dates',
        body: { new_start_date: '2027-07-08' },
      })
      expect(w.emitted('updated')).toHaveLength(1)
      expect(w.emitted('moved')).toHaveLength(1)
    })
  })
})
