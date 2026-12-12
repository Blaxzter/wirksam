import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

/**
 * Which writes refetch the sidebar: those that change its tasks, bookings or
 * open-shift counts, and none of the vouchers' or shared lists' own, with one
 * exception: taking people off a list frees their places.
 */

const refresh = vi.hoisted(() => vi.fn())
vi.mock('@/stores/sidebar', () => ({ useSidebarStore: () => ({ refresh }) }))

const getAccessToken = vi.hoisted(() => vi.fn(async (): Promise<string | null> => 'token'))
const discardAccessToken = vi.hoisted(() => vi.fn())
vi.mock('@/lib/auth-session', () => ({
  authSession: { getAccessToken, discardAccessToken },
}))

const push = vi.hoisted(() => vi.fn())
vi.mock('@/router', () => ({
  default: {
    push,
    currentRoute: { value: { fullPath: '/events', matched: [{ beforeEnter: () => true }] } },
  },
}))

type SentOptions = { auth: () => Promise<string> }
const send = vi.hoisted(() =>
  vi.fn<(options: SentOptions) => Promise<unknown>>(async () => ({ data: null })),
)
vi.mock('@/client/client.gen', () => ({
  client: { get: send, post: send, put: send, delete: send, patch: send },
}))

beforeEach(() => {
  refresh.mockClear()
  send.mockReset()
  send.mockImplementation(async () => ({ data: null }))
  getAccessToken.mockReset()
  getAccessToken.mockImplementation(async () => 'token')
  discardAccessToken.mockClear()
  push.mockClear()
})

/** What the generated client throws when the API refuses the access token. */
function refused(code: string) {
  return Object.assign(new Error('Request failed with status code 401'), {
    response: { status: 401, data: { code } },
  })
}

/** Run the request's auth callback, as the generated client does before sending. */
async function sendWithToken(options: SentOptions) {
  await options.auth()
}

describe('useAuthenticatedClient: the sidebar', () => {
  it.each([
    ['/bookings/'],
    ['/tasks/t1'],
    ['/shifts/s1'],
    ['/events/e1'],
    ['/shared-lists/l1/signups/remove'],
  ])('refetches after a write to %s', async (url) => {
    await useAuthenticatedClient().post({ url })
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['/events/e1/vouchers/redeem'],
    ['/events/e1/shared-lists'],
    ['/events/e1/shared-lists/bulk'],
    ['/shared-lists/l1/pause'],
    ['/users/me'],
  ])('leaves it alone after a write to %s', async (url) => {
    await useAuthenticatedClient().post({ url })
    expect(refresh).not.toHaveBeenCalled()
  })

  it('leaves it alone after a read', async () => {
    await useAuthenticatedClient().get({ url: '/bookings/' })
    expect(refresh).not.toHaveBeenCalled()
  })

  it('sends the bearer token with every request', async () => {
    await useAuthenticatedClient().patch({ url: '/events/e1' })
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/events/e1',
        security: [expect.objectContaining({ scheme: 'bearer' })],
      }),
    )
  })
})

describe('useAuthenticatedClient: a refused access token', () => {
  it('renews the token once and sends the request again', async () => {
    send.mockImplementationOnce(async (options: SentOptions) => {
      await sendWithToken(options)
      throw refused('auth.session_revoked')
    })
    getAccessToken.mockResolvedValueOnce('old').mockResolvedValue('new')

    await useAuthenticatedClient().get({ url: '/users/me' })

    expect(discardAccessToken).toHaveBeenCalledWith('old')
    expect(send).toHaveBeenCalledTimes(2)
    expect(push).not.toHaveBeenCalled()
  })

  it('sends the visitor to sign in when the session is over', async () => {
    send.mockImplementationOnce(async (options: SentOptions) => {
      await sendWithToken(options)
      throw refused('auth.session_revoked')
    })
    getAccessToken.mockResolvedValueOnce('old').mockResolvedValue(null)

    await expect(useAuthenticatedClient().get({ url: '/users/me' })).rejects.toThrow()

    expect(send).toHaveBeenCalledTimes(1)
    await vi.waitFor(() =>
      expect(push).toHaveBeenCalledWith({ name: 'login', query: { redirect: '/events' } }),
    )
  })

  it('leaves any other 401 alone', async () => {
    send.mockImplementationOnce(async (options: SentOptions) => {
      await sendWithToken(options)
      throw refused('auth.invalid_credentials')
    })

    await expect(useAuthenticatedClient().post({ url: '/auth/change-password' })).rejects.toThrow()

    expect(send).toHaveBeenCalledTimes(1)
    expect(discardAccessToken).not.toHaveBeenCalled()
  })
})
