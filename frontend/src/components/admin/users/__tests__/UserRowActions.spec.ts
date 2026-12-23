// @vitest-environment jsdom
import { mount } from '@vue/test-utils'

import { describe, expect, it, vi } from 'vitest'

import UserRowActions from '@/components/admin/users/UserRowActions.vue'

import type { UserRead } from '@/client/types.gen'
import i18n from '@/locales/i18n'

/**
 * The row menu of user management: one's own row has none, because the
 * server refuses to let a superadmin deactivate, demote or delete themselves.
 */

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ profile: { id: 'admin1' } }) }))

function user(id: string): UserRead {
  return {
    id,
    subject: `local|${id}`,
    email: `${id}@example.org`,
    name: 'Ada Admin',
    roles: ['admin'],
    is_active: true,
    approval_status: 'approved',
    rejection_reason: null,
    created_at: '2026-11-01T10:00:00',
    updated_at: '2026-11-01T10:00:00',
  } as UserRead
}

function mountRow(id: string) {
  return mount(UserRowActions, {
    props: { user: user(id), disabled: false },
    global: { plugins: [i18n] },
  })
}

describe('UserRowActions', () => {
  it('offers the actions on someone else’s row', () => {
    expect(mountRow('u2').find('button').exists()).toBe(true)
  })

  it('offers nothing on one’s own row', () => {
    expect(mountRow('admin1').find('button').exists()).toBe(false)
  })
})
