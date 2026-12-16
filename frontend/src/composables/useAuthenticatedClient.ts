import { useSidebarStore } from '@/stores/sidebar'

import { client } from '@/client/client.gen'
import type { Auth } from '@/client/core/auth.gen'
import { authSession } from '@/lib/auth-session'

type HttpVerb = 'get' | 'post' | 'put' | 'delete' | 'patch'

// Mutations on these resource paths change what the sidebar shows
// (tasks, my bookings, open-shift counts, event list).
const SIDEBAR_AFFECTING_PATH = /\/(bookings|tasks|shifts|events)(\/|$|\?)/
// ...except vouchers and shared lists, which live under /events/ but change
// nothing the sidebar shows. Without this, every new voucher code (one every two
// minutes while it is on screen), every redemption at a stand and every pause of
// a list would refetch it.
const SIDEBAR_IGNORED_PATH = /\/(vouchers|shared-lists)(\/|$|\?)/
// Taking people off a shared list is the one list change that does show there:
// it frees their places, which the open-shift counts include.
const SIDEBAR_FREES_PLACES_PATH = /\/shared-lists\/[^/]+\/signups\/remove$/

function affectsSidebar(url: string): boolean {
  if (SIDEBAR_FREES_PLACES_PATH.test(url)) return true
  return SIDEBAR_AFFECTING_PATH.test(url) && !SIDEBAR_IGNORED_PATH.test(url)
}

// The 401s that say "this access token is no good any more" rather than
// "you may not": a token issued before the account was taken over (a password
// reset or an administrator's confirmation on another device), or one the
// server saw as expired before this browser did.
const RENEWABLE_REFUSALS = new Set(['auth.session_revoked', 'auth.token_expired'])

function refusedToken(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const response = (error as { response?: { status?: number; data?: unknown } }).response
  if (response?.status !== 401) return false
  const code = (response.data as { code?: unknown } | null | undefined)?.code
  return typeof code === 'string' && RENEWABLE_REFUSALS.has(code)
}

/**
 * After the session turned out to be over: back to the sign-in screen, if the
 * page needs one. Imported lazily because the router imports the auth store,
 * which builds this composable.
 */
async function leaveForSignIn(): Promise<void> {
  const { default: router } = await import('@/router')
  const current = router.currentRoute.value
  if (!current.matched.some((record) => record.beforeEnter)) return
  await router.push({ name: 'login', query: { redirect: current.fullPath } })
}

/**
 * Composable for making authenticated API calls
 * Uses the built-in security mechanism of the generated client
 */
export function useAuthenticatedClient() {
  /**
   * The bearer token for the next request.
   *
   * Read straight from the session module rather than from the auth store:
   * `stores/auth.ts` constructs this composable, so reaching back into the
   * store would close an import cycle. The module re-mints an access token that
   * is about to lapse behind this call, which is why it is awaited per request
   * instead of captured once.
   */
  const getAuthToken = async () => {
    const token = await authSession.getAccessToken()
    if (!token) {
      throw new Error('User is not authenticated')
    }
    return token
  }

  /**
   * Auth configuration for Bearer token
   */
  const bearerAuth: Auth = {
    type: 'http',
    scheme: 'bearer',
    in: 'header',
    name: 'Authorization',
  }

  /**
   * Auth callback that returns the token
   */
  const authCallback = async () => {
    return await getAuthToken()
  }

  /**
   * Generic authenticated request function
   */
  const makeAuthenticatedRequest = async <T, M extends HttpVerb>(
    method: M,
    options: Parameters<(typeof client)[M]>[0],
  ): Promise<T> => {
    type ClientMethodOptions = Parameters<(typeof client)[M]>[0]
    const clientMethod = client[method] as (opts: ClientMethodOptions) => Promise<T>

    const send = (auth: () => Promise<string>): Promise<T> =>
      clientMethod(
        typeof options === 'string'
          ? ({ url: options, security: [bearerAuth], auth } as ClientMethodOptions)
          : ({ ...options, security: [bearerAuth], auth } as ClientMethodOptions),
      )

    // A refused token is renewed once and the request sent again: the server
    // refuses it before the request does anything, so a retry repeats nothing.
    // When the renewal fails the session is gone (`refresh()` has cleared it).
    let sentToken: string | undefined
    let result: T
    try {
      result = await send(async () => {
        sentToken = await getAuthToken()
        return sentToken
      })
    } catch (error) {
      if (sentToken === undefined || !refusedToken(error)) throw error
      authSession.discardAccessToken(sentToken)
      if (!(await authSession.getAccessToken())) {
        void leaveForSignIn()
        throw error
      }
      result = await send(authCallback)
    }

    if (method !== 'get') {
      const url = typeof options === 'string' ? options : (options as { url?: string }).url
      if (url && affectsSidebar(url)) {
        useSidebarStore().refresh()
      }
    }

    return result
  }

  /**
   * HTTP method shortcuts with proper generic type support
   * Usage: await get<{ data: { items: UserProfile[] } }>({ url: '/users/' })
   */
  const get = async <T>(options: Parameters<typeof client.get>[0]): Promise<T> =>
    makeAuthenticatedRequest<T, 'get'>('get', options)

  const post = async <T>(options: Parameters<typeof client.post>[0]): Promise<T> =>
    makeAuthenticatedRequest<T, 'post'>('post', options)

  const put = async <T>(options: Parameters<typeof client.put>[0]): Promise<T> =>
    makeAuthenticatedRequest<T, 'put'>('put', options)

  const del = async <T = void>(options: Parameters<typeof client.delete>[0]): Promise<T> =>
    makeAuthenticatedRequest<T, 'delete'>('delete', options)

  const patch = async <T>(options: Parameters<typeof client.patch>[0]): Promise<T> =>
    makeAuthenticatedRequest<T, 'patch'>('patch', options)

  return {
    getAuthToken,
    makeAuthenticatedRequest,
    get,
    post,
    put,
    delete: del,
    patch,
  }
}
