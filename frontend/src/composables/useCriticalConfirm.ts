import { computed, reactive, ref } from 'vue'

import { useAuthenticatedClient } from '@/composables/useAuthenticatedClient'

import type { AdminReauthStatus } from '@/client/types.gen'
import { normalizeApiError } from '@/lib/api-errors'
import i18n from '@/locales/i18n'

/** What every critical admin action sends besides its own fields (`AdminCriticalConfirm`). */
export interface CriticalConfirmBody {
  reason: string
  password?: string
}

export const REASON_MIN = 3
export const REASON_MAX = 500

/**
 * The confirmation in front of a critical superadmin action (assigning an
 * event's owner, deleting an event, ...): a reason for the admin log, and the
 * password unless it was confirmed on this device in the last 10 minutes.
 *
 * One instance per dialog. `open()` asks the server every time whether the
 * grace still holds rather than remembering a "valid until" here: under the
 * E2E header bypass there is no session, the answer is always "no", and a
 * local guess would hide the field and earn a `reauth_required` every time.
 *
 * `submit(send)` hands `send` the body and turns the refusals that belong to
 * this form into messages on it, returning `undefined`; the dialog stays open.
 * Anything else is rethrown for the caller to toast. Returned as a reactive
 * object so it can be passed to `CriticalConfirmFields` as one prop.
 */
export function useCriticalConfirm() {
  const { get } = useAuthenticatedClient()

  const reason = ref('')
  const password = ref('')
  /** True until the server says a grace holds; also the safe answer when it cannot be asked. */
  const needsPassword = ref(true)
  const statusLoading = ref(false)
  const submitting = ref(false)
  const reasonError = ref<string | null>(null)
  const passwordError = ref<string | null>(null)
  const formError = ref<string | null>(null)
  /** The account has no password at all (`auth.no_password_set`): nothing to send. */
  const blocked = ref(false)
  /** Bumped when the password field should take focus; `CriticalConfirmFields` watches it. */
  const passwordFocus = ref(0)

  const reasonValid = computed(() => {
    const length = reason.value.trim().length
    return length >= REASON_MIN && length <= REASON_MAX
  })

  const canSubmit = computed(
    () =>
      reasonValid.value &&
      !blocked.value &&
      !statusLoading.value &&
      !submitting.value &&
      (!needsPassword.value || password.value.length > 0),
  )

  function clearErrors() {
    reasonError.value = null
    passwordError.value = null
    formError.value = null
  }

  /** For `CriticalConfirmFields`, which gets this object as a prop and may not assign to it. */
  function setReason(value: string | number) {
    reason.value = String(value)
  }
  function setPassword(value: string | number) {
    password.value = String(value)
  }

  /** A fresh form: empty reason and password, then asks whether the grace holds. */
  async function open(): Promise<void> {
    reason.value = ''
    password.value = ''
    blocked.value = false
    await recheck()
  }

  /**
   * Asks again whether the grace holds, keeping what was typed: a dialog with
   * steps calls it when the confirmation step comes back, so a reason written
   * before going back is still there.
   */
  async function recheck(): Promise<void> {
    clearErrors()
    needsPassword.value = true
    statusLoading.value = true
    try {
      const res = await get<{ data: AdminReauthStatus }>({ url: '/admin/reauth' })
      needsPassword.value = !res.data.valid_until
    } catch {
      needsPassword.value = true
    } finally {
      statusLoading.value = false
    }
  }

  function askForPassword(message: string) {
    needsPassword.value = true
    passwordError.value = message
    passwordFocus.value += 1
  }

  async function submit<T>(
    send: (body: CriticalConfirmBody) => Promise<T>,
  ): Promise<T | undefined> {
    if (!canSubmit.value) return undefined
    submitting.value = true
    clearErrors()
    const body: CriticalConfirmBody = { reason: reason.value.trim() }
    if (needsPassword.value) body.password = password.value
    try {
      return await send(body)
    } catch (error) {
      const problem = normalizeApiError(error)
      if (problem.status === 403 && problem.code === 'admin.reauth_required') {
        // The grace ran out between opening and sending.
        askForPassword(problem.message)
      } else if (problem.status === 403 && problem.code === 'admin.password_incorrect') {
        password.value = ''
        askForPassword(problem.message)
      } else if (problem.status === 429) {
        formError.value = problem.message
      } else if (problem.status === 400 && problem.code === 'auth.no_password_set') {
        formError.value = problem.message
        blocked.value = true
      } else if (
        problem.status === 422 &&
        problem.errors?.some((item) => item.loc.includes('reason'))
      ) {
        reasonError.value = i18n.global.t('adminPlatform.reauth.reasonInvalid')
      } else {
        throw error
      }
      return undefined
    } finally {
      submitting.value = false
    }
  }

  return reactive({
    reason,
    password,
    needsPassword,
    statusLoading,
    submitting,
    reasonError,
    passwordError,
    formError,
    blocked,
    passwordFocus,
    canSubmit,
    setReason,
    setPassword,
    open,
    recheck,
    submit,
  })
}

export type CriticalConfirm = ReturnType<typeof useCriticalConfirm>
