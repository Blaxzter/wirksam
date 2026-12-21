/**
 * What the outside world can find: the public pages, their URLs per language,
 * and the copy that describes them to search engines and LLM crawlers.
 *
 * Shared by the running app (`installPageHead` keeps `<title>` and the meta
 * description in step on client-side navigation) and by the build-time
 * prerender (`scripts/prerender.mjs`), which writes the same pages out as static
 * HTML together with the sitemap and `llms.txt`. One list, so a page added here
 * shows up in all of them.
 */
import {
  DOC_PAGES,
  type DocKind,
  USE_CASES,
  docId,
  docPath,
  docRouteName,
} from '@/lib/content-pages'

export const PUBLIC_LOCALES = ['en', 'de'] as const
export type PublicLocale = (typeof PUBLIC_LOCALES)[number]

/** Served without a prefix. Every other locale lives under `/<locale>/…`. */
export const DEFAULT_PUBLIC_LOCALE: PublicLocale = 'en'

export interface PublicPage {
  /** Route name in `router/routes.ts`. */
  routeName: string
  /** Path without the locale prefix. */
  path: string
  /** Key under `preauth.seo` holding `title` and `description`. */
  seoKey: string
  /**
   * Whether the build writes this page out as static HTML. Privacy and the
   * impressum are left to the SPA: both print the operator's name and address
   * from runtime config, which a build shared by every deployment cannot know.
   * A page that is not prerendered is also left out of the sitemap.
   */
  prerender: boolean
  changefreq: 'weekly' | 'monthly' | 'yearly'
  priority: number
  /**
   * The runtime switch this page exists under. With it off the page is neither
   * prerendered nor in the sitemap, and the router sends its URL elsewhere.
   */
  requires?: 'LANDING_ENABLED'
  /**
   * Full i18n key of the page's short name. Set on the pages below the landing
   * page, which the prerender gives a BreadcrumbList.
   */
  breadcrumbKey?: string
  /**
   * Full i18n key of the line under the title on the page's own link-preview
   * card. A page without one shares the landing page's card (`ogImagePath`).
   */
  taglineKey?: string
  /**
   * The page's FAQ, mirrored into FAQPage JSON-LD by the prerender: the i18n
   * key holding the items, and their keys in display order. The landing page's
   * FAQ is not here because what it shows depends on a runtime switch (`faqKeys`).
   */
  faq?: { base: string; keys: readonly string[] }
  /**
   * The page one level up in the BreadcrumbList, between the landing page and
   * this one. Its route name.
   */
  parent?: string
  /** Set on a feature page or guide: its Markdown, for HowTo and FAQPage JSON-LD. */
  doc?: { id: string; kind: DocKind }
}

export const PUBLIC_PAGES: readonly PublicPage[] = [
  {
    routeName: 'landing',
    path: '/',
    seoKey: 'landing',
    prerender: true,
    changefreq: 'monthly',
    priority: 1,
    requires: 'LANDING_ENABLED',
  },
  // The content pages are about WirkSam itself, the public project, so they go
  // with the landing page: an app-only deployment has no use for a comparison
  // with other tools on its own domain.
  {
    routeName: 'alternatives',
    path: '/alternatives',
    seoKey: 'alternatives',
    prerender: true,
    changefreq: 'monthly',
    priority: 0.8,
    requires: 'LANDING_ENABLED',
    breadcrumbKey: 'preauth.alternatives.breadcrumb',
    taglineKey: 'preauth.content.related.pages.alternatives.description',
  },
  {
    routeName: USE_CASES.clubFestival.routeName,
    path: '/use-cases/club-festival',
    seoKey: 'clubFestival',
    prerender: true,
    changefreq: 'monthly',
    priority: 0.8,
    requires: 'LANDING_ENABLED',
    breadcrumbKey: 'preauth.useCases.clubFestival.breadcrumb',
    taglineKey: 'preauth.content.related.pages.clubFestival.description',
    faq: { base: 'preauth.useCases.clubFestival.faq.items', keys: USE_CASES.clubFestival.faq },
  },
  {
    routeName: 'features',
    path: '/features',
    seoKey: 'features',
    prerender: true,
    changefreq: 'monthly',
    priority: 0.8,
    requires: 'LANDING_ENABLED',
    breadcrumbKey: 'preauth.docs.hubs.feature.breadcrumb',
    taglineKey: 'preauth.content.related.pages.features.description',
  },
  {
    routeName: 'guides',
    path: '/guides',
    seoKey: 'guides',
    prerender: true,
    changefreq: 'monthly',
    priority: 0.8,
    requires: 'LANDING_ENABLED',
    breadcrumbKey: 'preauth.docs.hubs.guide.breadcrumb',
    taglineKey: 'preauth.content.related.pages.guides.description',
  },
  ...DOC_PAGES.map((page): PublicPage => ({
    routeName: docRouteName(page),
    path: docPath(page),
    seoKey: page.key,
    prerender: true,
    changefreq: 'monthly',
    priority: 0.7,
    requires: 'LANDING_ENABLED',
    breadcrumbKey: `preauth.docs.pages.${page.key}.name`,
    taglineKey: `preauth.docs.pages.${page.key}.tagline`,
    parent: page.kind === 'feature' ? 'features' : 'guides',
    doc: { id: docId(page), kind: page.kind },
  })),
  {
    routeName: 'preauth-changelog',
    path: '/changelog',
    seoKey: 'changelog',
    prerender: true,
    changefreq: 'weekly',
    priority: 0.5,
  },
  {
    routeName: 'terms',
    path: '/terms',
    seoKey: 'terms',
    prerender: true,
    changefreq: 'yearly',
    priority: 0.3,
  },
  {
    routeName: 'privacy',
    path: '/privacy',
    seoKey: 'privacy',
    prerender: false,
    changefreq: 'yearly',
    priority: 0.3,
  },
  {
    routeName: 'impressum',
    path: '/impressum',
    seoKey: 'impressum',
    prerender: false,
    changefreq: 'yearly',
    priority: 0.2,
  },
]

/** The FAQ on the landing page, in display order. `demo` only shows while the demo is offered. */
export const FAQ_KEYS = [
  'what',
  'audience',
  'cost',
  'account',
  'visibility',
  'reminders',
  'calendar',
  'reuse',
  'shortStaffed',
  'look',
  'data',
  'demo',
  'languages',
  'selfHost',
] as const

export function faqKeys(demoEnabled: boolean): readonly (typeof FAQ_KEYS)[number][] {
  return demoEnabled ? FAQ_KEYS : FAQ_KEYS.filter((key) => key !== 'demo')
}

export function isPublicLocale(value: unknown): value is PublicLocale {
  return PUBLIC_LOCALES.includes(value as PublicLocale)
}

/** `/privacy` + `de` → `/de/privacy`; the default locale keeps the bare path. */
export function localizedPath(path: string, locale: PublicLocale): string {
  if (locale === DEFAULT_PUBLIC_LOCALE) return path
  return path === '/' ? `/${locale}` : `/${locale}${path}`
}

/**
 * The page's link-preview card, a path under `public/`. The files are written
 * by `scripts/generate-og-images.mjs` and committed.
 */
export function ogImagePath(page: PublicPage, locale: PublicLocale): string {
  return page.taglineKey ? `/og/${locale}${page.path}.jpg` : `/og/wirksam-${locale}.png`
}

export function publicPageFor(routeName: unknown): PublicPage | undefined {
  return PUBLIC_PAGES.find((page) => page.routeName === routeName)
}
