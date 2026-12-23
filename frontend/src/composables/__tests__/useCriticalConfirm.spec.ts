import { AxiosError, type AxiosResponse } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useCriticalConfirm } from '@/composables/useCriticalConfirm'

import i18n from '@/locales/i18n'

/**
 * The confirmation in front of a critical admin action: the server says
 * whether the password is still confirmed, and the refusals that belong to
 * the form (password, reason, rate limit) land on it instead of in a toast.
 */

const api = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/composables/useAuthenticatedClient', () => ({
  useAuthenticatedClient: () => ({ get: api.get }),
}))

function problem(status: number, code?: string, extra: Record<string, unknown> = {}) {
  const error = new AxiosError('refused')
  error.response = {
    status,
    data: { status, title: 'Refused', ...(code ? { code } : {}), ...extra },
  } as AxiosResponse
  return error
}

async function opened(validUntil: string | null) {
  api.get.mockResolvedValue({ data: { valid_until: validUntil } })
  const confirm = useCriticalConfirm()
  await confirm.open()
  return confirm
}

beforeEach(() => {
  vi.resetAllMocks()
  i18n.global.locale.value = 'en'
})

describe('useCriticalConfirm', () => {
  it('asks the server on open and sends no password while the grace holds', async () => {
    const confirm = await opened('2026-12-21T15:10:00')
    expect(api.get).toHaveBeenCalledWith({ url: '/admin/reauth' })
    expect(confirm.needsPassword).toBe(false)

    confirm.setReason('  Owner left the club  ')
    expect(confirm.canSubmit).toBe(true)
    const send = vi.fn().mockResolvedValue('ok')

    await expect(confirm.submit(send)).resolves.toBe('ok')
    expect(send).toHaveBeenCalledWith({ reason: 'Owner left the club' })
  })

  it('needs a password without a grace and sends it', async () => {
    const confirm = await opened(null)
    expect(confirm.needsPassword).toBe(true)
    confirm.setReason('Request by mail')
    expect(confirm.canSubmit).toBe(false)
    confirm.setPassword('secret')
    expect(confirm.canSubmit).toBe(true)

    const send = vi.fn().mockResolvedValue(1)
    await confirm.submit(send)
    expect(send).toHaveBeenCalledWith({ reason: 'Request by mail', password: 'secret' })
  })

  it('asks for the password when the status cannot be read', async () => {
    api.get.mockRejectedValue(new Error('offline'))
    const confirm = useCriticalConfirm()
    await confirm.open()
    expect(confirm.needsPassword).toBe(true)
    expect(confirm.statusLoading).toBe(false)
  })

  it('holds back a reason under 3 characters', async () => {
    const confirm = await opened('2026-12-21T15:10:00')
    confirm.setReason(' ab ')
    expect(confirm.canSubmit).toBe(false)
    const send = vi.fn()
    await expect(confirm.submit(send)).resolves.toBeUndefined()
    expect(send).not.toHaveBeenCalled()
  })

  it('flips to the password when the grace ran out in between, then sends it', async () => {
    const confirm = await opened('2026-12-21T15:10:00')
    confirm.setReason('Request by mail')
    const send = vi
      .fn()
      .mockRejectedValueOnce(problem(403, 'admin.reauth_required'))
      .mockResolvedValueOnce('done')

    await expect(confirm.submit(send)).resolves.toBeUndefined()
    expect(confirm.needsPassword).toBe(true)
    expect(confirm.passwordError).toBe('Please confirm your password to continue.')
    expect(confirm.passwordFocus).toBe(1)

    confirm.setPassword('secret')
    await expect(confirm.submit(send)).resolves.toBe('done')
    expect(send).toHaveBeenLastCalledWith({ reason: 'Request by mail', password: 'secret' })
    expect(confirm.passwordError).toBeNull()
  })

  it('clears a wrong password and says so', async () => {
    const confirm = await opened(null)
    confirm.setReason('Request by mail')
    confirm.setPassword('wrong')

    await confirm.submit(vi.fn().mockRejectedValue(problem(403, 'admin.password_incorrect')))
    expect(confirm.password).toBe('')
    expect(confirm.passwordError).toBe('That password is not correct.')
    expect(confirm.submitting).toBe(false)
  })

  it('shows a rate limit on the form', async () => {
    const confirm = await opened(null)
    confirm.setReason('Request by mail')
    confirm.setPassword('secret')

    await confirm.submit(vi.fn().mockRejectedValue(problem(429, 'auth.rate_limited')))
    expect(confirm.formError).toBe('Too many attempts. Please wait a few minutes and try again.')
    expect(confirm.canSubmit).toBe(true)
  })

  it('blocks the form for an account without a password', async () => {
    const confirm = await opened(null)
    confirm.setReason('Request by mail')
    confirm.setPassword('secret')

    await confirm.submit(vi.fn().mockRejectedValue(problem(400, 'auth.no_password_set')))
    expect(confirm.formError).toContain('no password yet')
    expect(confirm.blocked).toBe(true)
    expect(confirm.canSubmit).toBe(false)
  })

  it('puts a refused reason on the reason field', async () => {
    const confirm = await opened('2026-12-21T15:10:00')
    confirm.setReason('Request by mail')
    const refusal = problem(422, undefined, {
      errors: [{ loc: ['body', 'reason'], msg: 'too short', type: 'string_too_short' }],
    })

    await confirm.submit(vi.fn().mockRejectedValue(refusal))
    expect(confirm.reasonError).toBe('Please write between 3 and 500 characters.')
  })

  it('rethrows anything else for the caller', async () => {
    const confirm = await opened('2026-12-21T15:10:00')
    confirm.setReason('Request by mail')
    const refusal = problem(409, 'event.already_owner')

    await expect(confirm.submit(vi.fn().mockRejectedValue(refusal))).rejects.toBe(refusal)
    expect(confirm.submitting).toBe(false)
    expect(confirm.formError).toBeNull()
  })

  it('starts over on every open', async () => {
    const confirm = await opened(null)
    confirm.setReason('Request by mail')
    confirm.setPassword('wrong')
    await confirm.submit(vi.fn().mockRejectedValue(problem(403, 'admin.password_incorrect')))

    api.get.mockResolvedValue({ data: { valid_until: '2026-12-21T15:10:00' } })
    await confirm.open()
    expect(confirm.reason).toBe('')
    expect(confirm.passwordError).toBeNull()
    expect(confirm.needsPassword).toBe(false)
  })

  it('keeps what was typed on a recheck and asks the server again', async () => {
    const confirm = await opened(null)
    confirm.setReason('Request by mail')
    confirm.setPassword('wrong')
    await confirm.submit(vi.fn().mockRejectedValue(problem(403, 'admin.password_incorrect')))
    confirm.setPassword('secret')

    api.get.mockResolvedValue({ data: { valid_until: '2026-12-21T15:10:00' } })
    await confirm.recheck()
    expect(api.get).toHaveBeenCalledTimes(2)
    expect(confirm.reason).toBe('Request by mail')
    expect(confirm.password).toBe('secret')
    expect(confirm.passwordError).toBeNull()
    expect(confirm.needsPassword).toBe(false)
  })
})
