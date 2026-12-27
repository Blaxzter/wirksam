import { type RouteRecordRaw, createMemoryHistory, createRouter } from 'vue-router'

import { useAreaStore } from '@/stores/area'

import { createRoutes } from '@/router/routes'

/** The app's own records, so names and meta are the real ones, with empty pages. */
function blank(records: RouteRecordRaw[]): RouteRecordRaw[] {
  return records.map(
    (record) =>
      ({
        ...record,
        ...(record.component && { component: { template: '<div />' } }),
        ...(record.children && { children: blank(record.children) }),
      }) as RouteRecordRaw,
  )
}

/** A router that has been at each path in turn, and the area store told of it as by the layout. */
export async function visit(...paths: string[]) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: blank(createRoutes(() => true)),
  })
  const store = useAreaStore()
  router.afterEach((to) => store.remember(to))
  for (const path of paths) await router.push(path)
  return router
}
