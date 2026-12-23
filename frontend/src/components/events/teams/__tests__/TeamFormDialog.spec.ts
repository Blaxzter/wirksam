// @vitest-environment jsdom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import { afterEach, describe, expect, it, vi } from 'vitest'

import TeamFormDialog from '@/components/events/teams/TeamFormDialog.vue'

import type { EventTeamRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * Saving a team with approval switched off lets everyone waiting in and deletes
 * their files, so the form says so first.
 */

const api = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({ useAuthenticatedClient: () => api }))
vi.mock('vue-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/api-errors', () => ({ toastApiError: vi.fn() }))

enableAutoUnmount(afterEach)

const passthrough = { template: '<div><slot /></div>' }

function team(overrides: Partial<EventTeamRead> = {}): EventTeamRead {
  return {
    id: 't1',
    event_id: 'e1',
    name: 'Cash desk',
    requires_approval: true,
    pending_count: 2,
    requirements: [],
    ...overrides,
  } as EventTeamRead
}

async function mountForm(editing: EventTeamRead | null) {
  const w = mount(TeamFormDialog, {
    attachTo: document.body,
    props: { eventId: 'e1', team: editing, open: false },
    global: {
      plugins: [i18n],
      stubs: {
        ResponsiveDialog: passthrough,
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
  await flushPromises()
  return w
}

const warning = '[data-testid="team-approval-off-warning"]'

async function switchApprovalOff(w: Awaited<ReturnType<typeof mountForm>>) {
  await w.get('[data-testid="team-requires-approval"]').trigger('click')
  await flushPromises()
}

describe('TeamFormDialog', () => {
  it('stays quiet until approval is switched off', async () => {
    const w = await mountForm(team())
    expect(w.find(warning).exists()).toBe(false)
  })

  it('says how many people get in and that their files go', async () => {
    const w = await mountForm(team())
    await switchApprovalOff(w)
    expect(w.get(warning).text()).toContain('2 people')
    expect(w.get(warning).text()).toContain('deleted')
  })

  it('takes the singular for one person', async () => {
    const w = await mountForm(team({ pending_count: 1 }))
    await switchApprovalOff(w)
    expect(w.get(warning).text()).toContain('The person waiting')
  })

  it('has nothing to say when nobody is waiting', async () => {
    const w = await mountForm(team({ pending_count: 0 }))
    await switchApprovalOff(w)
    expect(w.find(warning).exists()).toBe(false)
  })

  it('has nothing to say for a team that was open already, or a new one', async () => {
    const open = await mountForm(team({ requires_approval: false }))
    expect(open.find(warning).exists()).toBe(false)

    const fresh = await mountForm(null)
    await switchApprovalOff(fresh)
    expect(fresh.find(warning).exists()).toBe(false)
  })
})

describe('TeamFormDialog: what is missing', () => {
  const requirement = (id: string, label: string) => ({ id, label, ask_issue_date: false })

  async function save(w: Awaited<ReturnType<typeof mountForm>>) {
    await w.get('[data-testid="btn-save-team"]').trigger('click')
    await flushPromises()
  }

  it('says it at the name, and goes there', async () => {
    api.post.mockClear()
    const w = await mountForm(null)
    expect(w.find('[data-testid="team-name-error"]').exists()).toBe(false)
    await save(w)

    const name = w.get('[data-testid="team-name"]')
    const error = w.get('[data-testid="team-name-error"]')
    expect(name.attributes('aria-invalid')).toBe('true')
    expect(name.attributes('aria-describedby')).toBe(error.attributes('id'))
    expect(document.activeElement).toBe(name.element)
    expect(api.post).not.toHaveBeenCalled()

    await name.setValue('Bar')
    expect(w.find('[data-testid="team-name-error"]').exists()).toBe(false)
  })

  it('marks the check that is empty and the second of two equal ones', async () => {
    api.patch.mockClear()
    const w = await mountForm(
      team({
        requirements: [
          requirement('r1', 'First aid'),
          requirement('r2', 'first aid '),
          requirement('r3', ''),
        ] as EventTeamRead['requirements'],
      }),
    )
    await save(w)

    expect(w.find('[data-testid="team-requirement-label-error-0"]').exists()).toBe(false)
    expect(w.find('[data-testid="team-requirement-label-error-1"]').exists()).toBe(true)
    expect(w.find('[data-testid="team-requirement-label-error-2"]').exists()).toBe(true)
    expect(document.activeElement).toBe(w.get('[data-testid="team-requirement-label-1"]').element)
    expect(api.patch).not.toHaveBeenCalled()
  })
})
