// @vitest-environment jsdom
import { shallowMount } from '@vue/test-utils'

import { describe, expect, it } from 'vitest'

import i18n from '@/locales/i18n'
import PlatformActivityView from '@/views/admin/PlatformActivityView.vue'

/** The page is called what the platform menu calls it. */

describe('PlatformActivityView', () => {
  it('takes its heading from the menu entry', () => {
    const w = shallowMount(PlatformActivityView, { global: { plugins: [i18n] } })
    expect(w.get('[data-testid="page-heading"]').text()).toBe(
      i18n.global.t('adminPlatform.nav.activity'),
    )
  })
})
