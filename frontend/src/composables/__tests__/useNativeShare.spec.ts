// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useNativeShare } from '@/composables/useNativeShare'

/**
 * The share sheet: offered only on a touch device that has one, and telling a
 * sheet closed again from one that never opened, which needs another way out.
 */

function setPointer(coarse: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: coarse,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

function setShare(share: unknown) {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
}

beforeEach(() => setPointer(true))
afterEach(() => setShare(undefined))

describe('useNativeShare', () => {
  it('is offered on a touch device with a share sheet, and nowhere else', () => {
    setShare(vi.fn())
    expect(useNativeShare().canShare.value).toBe(true)

    setPointer(false)
    expect(useNativeShare().canShare.value).toBe(false)

    setPointer(true)
    setShare(undefined)
    expect(useNativeShare().canShare.value).toBe(false)
  })

  it('hands the data over and says what came of it', async () => {
    const share = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new DOMException('closed', 'AbortError'))
      .mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
    setShare(share)
    const native = useNativeShare()
    const data = { url: 'https://example.org/l/abc' }

    expect(await native.share(data)).toBe('shared')
    expect(share).toHaveBeenCalledWith(data)
    expect(await native.share(data)).toBe('dismissed')
    expect(await native.share(data)).toBe('failed')
  })
})
