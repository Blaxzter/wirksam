# Layouts

Layouts are parent routes in `frontend/src/router/routes.ts`; the pages are their
children. The components are in `frontend/src/layout/`.

| Layout | Paths | For |
|---|---|---|
| `PreAuthLayout` | `/`, `/de/...` | Public pages, prerendered at build time |
| `AuthLayout` | `/login`, `/register`, ... | Sign-in, registration, password recovery |
| `GuestLayout` | `/l/...` and the guests' own pages | Shared lists, without an account |
| `PostAuthLayout` | `/app/...` | Everything after signing in, behind `authGuard` |
| `PrintLayout` | `/print/...` | Sheets to print |
| `NoLayout` | `/account-suspended`, `/account-pending` | Notices without navigation |

## The three levels of the app

`PostAuthLayout` shows one of three levels. Which one is decided by the route's
`meta.area`, so a link is all it takes to get from one to another:

| Level | Paths | `meta.area` | Who |
|---|---|---|---|
| Everyday app | `/app/...` | none | Everybody signed in |
| Event area | `/app/manage/:eventId/...` | `'event'` | Whoever runs that event |
| Platform area | `/app/admin/...` | `'platform'` | The superadmin |

They share one layout, so the notification stream and everything else that
belongs to the whole app keeps running when somebody moves between them. What
changes are the menus: `AppSidebar` and `MobileBottomNav` in the everyday app,
`AreaSidebar` and `AreaBottomNav` in an area, with a coloured top bar that names
the area (`AreaTitle`) in place of breadcrumbs. The entries of both area menus
are defined once, in `composables/useAreaNav.ts`.

- **The event area is about the event in its address**, which need not be the
  one the app has open. Opening the area never changes the selected event. The
  menus around the page get the event from `EventManageView`, which publishes it
  to `stores/area.ts`.
- **All pages of the event area are one view**, `EventManageView`. It stays
  mounted while only the page changes, so what is typed into a form survives.
- **The way back** ("Back to the app", "Back to the platform") leads to the last
  page with its query. `stores/area.ts` keeps it for the browser tab.
- **`/app/event-settings/:eventId?` is the members' page.** Mails, push messages
  and bookmarks point there with `?tab=`. `areaRedirect` in `lib/areas.ts` sends
  whoever runs the event on to the matching page of the area, and sends everybody
  else back from the area to the members' page. New links to the area go there
  directly.

## Links into the event area

Always through `manageRoute`, with a real event id. A `manage-*` route without one
throws.

```typescript
import { manageRoute } from '@/lib/areas'

manageRoute(event.id) // the overview
manageRoute(event.id, 'people')
manageRoute(event.id, 'details', { from: 'clone' }) // with a query
```

The platform's pages are ordinary named routes: `{ name: 'admin-users' }`.

## Adding a page

### To the everyday app

A child of `postauth-layout`:

```typescript
{
  path: 'your-page',
  name: 'your-page',
  component: () => import('@/views/YourView.vue'),
  meta: {
    breadcrumbs: [
      { title: 'Home', titleKey: 'navigation.breadcrumbs.home', to: { name: 'home' } },
      { title: 'Your page', titleKey: 'yourPage.title' },
    ],
  },
},
```

### To the event area

1. Add the section to `MANAGE_SECTIONS` in `lib/areas.ts`. Its order is the order
   in the menu, and the route `manage-<section>` follows from it.
2. Give it an icon in `useAreaNav.ts` and texts under `areas.event.nav` and
   `areas.event.about` in `locales/{en,de}/areas.json`.
3. Show it in `EventManageView`, in an element with
   `data-testid="manage-section-<section>"`. A page with a form is kept with
   `v-show` once it was opened, and what it holds unsaved goes into the view's one
   `useUnsavedChanges`.

### To the platform area

1. A child of the `admin` route with a `titleKey`. It inherits the role check and
   the area, so neither is repeated.
2. An entry in `platformItems` in `useAreaNav.ts`. The phone's bar has room for
   four pages; a fifth moves behind "More" by itself.

## Route meta

| Key | Meaning |
|---|---|
| `area` | The admin area the page belongs to. Missing means the everyday app |
| `section` | The page of the event area, read by `EventManageView` |
| `titleKey` | The page's `<title>` where there are no breadcrumbs, as in both areas |
| `breadcrumbs` | See [`BREADCRUMB_USAGE.md`](BREADCRUMB_USAGE.md) |
| `requiresRole` | Platform role, only `'admin'` |
| `requiresEventManager` | Runs at least one event. Which one is checked by the page and the server |
| `selectedEventExempt` | Opens without a selected event, and with one that is over |
| `noReturn` | "Back to the app" never leads here: wizards, and pages that forward |
| `routerViewKey` | What the page is keyed by. Without one, every change of the address mounts it anew |
| `fullHeight` | The page fills the window below the top bar and the document does not scroll |

`meta` is inherited by child routes, so `area`, `requiresRole`,
`selectedEventExempt` and `routerViewKey` stand once at the parent of each area.
