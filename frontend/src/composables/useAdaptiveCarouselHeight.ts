import { type Ref, nextTick, onScopeDispose, watch } from 'vue'

import type { UnwrapRefCarouselApi } from '@/components/ui/carousel/interface'

/**
 * Dynamically adjusts the carousel container height to match the active slide,
 * preventing tall slides from leaving empty space below shorter ones.
 *
 * The slide is watched for as long as it is shown: a picture that loads late, a
 * list that arrives or a part that is folded open makes it taller, and whatever
 * the container does not follow is cut off and cannot be reached.
 *
 * Requires `items-start` on CarouselContent so slides don't stretch.
 */
export function useAdaptiveCarouselHeight(api: Ref<UnwrapRefCarouselApi | undefined>) {
  let observed: HTMLElement | null = null
  // Missing only where nothing is laid out: the prerender and unit tests.
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => sync())

  function sync() {
    const a = api.value
    if (!a) return
    const root = a.rootNode()
    const active = a.slideNodes()[a.selectedScrollSnap()]
    if (!root || !active) return
    if (active !== observed) {
      observer?.disconnect()
      observer?.observe(active)
      observed = active
    }
    const remaining = window.innerHeight - root.getBoundingClientRect().top - 48
    root.style.height = `${Math.max(active.offsetHeight, remaining)}px`
  }

  watch(api, (a) => {
    if (!a) return
    a.rootNode().style.transition = 'height 300ms ease'
    a.on('select', sync)
    a.on('resize', sync)
    nextTick(sync)
  })

  onScopeDispose(() => observer?.disconnect())

  return { syncHeight: sync }
}
