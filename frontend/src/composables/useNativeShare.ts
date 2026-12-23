import { type ComputedRef, computed } from 'vue'

import { useMediaQuery } from '@vueuse/core'

/** `dismissed`: the sheet was closed again without choosing anything. */
export type ShareOutcome = 'shared' | 'dismissed' | 'failed'

export interface NativeShare {
  /** The device has a share sheet worth offering: a button for it may show. */
  canShare: ComputedRef<boolean>
  /** Call it from a tap, or the browser refuses. */
  share: (data: ShareData) => Promise<ShareOutcome>
}

/**
 * The phone's own share sheet, which puts a link into a group chat without a
 * trip through the clipboard.
 *
 * Only where a finger is the main pointer: desktop browsers have
 * `navigator.share` too, but their sheet offers little that copying does not.
 * Always keep a copy button beside it, for everywhere else and for `failed`.
 */
export function useNativeShare(): NativeShare {
  const touch = useMediaQuery('(pointer: coarse)')
  const canShare = computed(
    () => touch.value && typeof navigator !== 'undefined' && typeof navigator.share === 'function',
  )

  async function share(data: ShareData): Promise<ShareOutcome> {
    try {
      await navigator.share(data)
      return 'shared'
    } catch (error) {
      return error instanceof DOMException && error.name === 'AbortError' ? 'dismissed' : 'failed'
    }
  }

  return { canShare, share }
}
