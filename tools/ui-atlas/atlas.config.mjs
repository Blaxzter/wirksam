/** What the engine has to know about WirkSam. Another app brings its own file like this one. */
import { SCREENS } from './screens/index.mjs'
import { PAGES } from './screens/pages.mjs'
import { API, BACKEND, FRONTEND } from './stack.mjs'

export function makeConfig({ lang }) {
  const locale = lang === 'de' ? 'de-DE' : 'en-GB'
  return {
    app: 'WirkSam',
    baseUrl: FRONTEND,
    locale,
    timezone: 'Europe/Berlin',
    devices: {
      desktop: { width: 1440, height: 900 },
      phone: { width: 390, height: 844, touch: true },
    },
    pages: PAGES,
    screens: SCREENS,
    maxHeight: 3000,
    // Ships in no build, or says hello over whatever is behind it.
    strip: ['#__vue-devtools-container__', '#vue-inspector-container', 'vite-error-overlay', '[data-sonner-toaster]'],
    // On screen when a page crashed: the capture tries again instead of keeping that picture.
    broken: '[data-testid="error-boundary"]',
    expectedFailures: [/^\/config\.js$/, /^\/api\/v1\/auth\/refresh$/],
    assetOrigins: [FRONTEND, BACKEND],

    /** Sign in as `screen.as` the way the E2E suite does (`frontend/e2e/fixtures.ts`), or stay out. */
    async enter(page, screen, world) {
      const person = world.people[screen.as]
      await page.addInitScript(
        ([locale, user]) => {
          localStorage.setItem('locale', locale)
          localStorage.setItem('wirksam-last-seen-changelog', '99.99.99')
          localStorage.setItem('wirksam-cookie-notice-dismissed', '1')
          if (user) localStorage.setItem('wirksam-e2e-user', JSON.stringify(user))
        },
        [lang, person ?? null],
      )
      if (!person) return
      await page.context().addCookies([{ name: 'e2e_bypass', value: '1', url: FRONTEND }])
      await page.route(`${API}/**`, (route) =>
        route.continue({ headers: { ...route.request().headers(), 'x-test-user-email': person.email } }),
      )
    },

    /** Loaded means: no skeleton left. */
    async ready(page) {
      await page
        .waitForFunction(() => !document.querySelector('[data-slot="skeleton"]'), null, { timeout: 6000 })
        .catch(() => {})
    },
  }
}
