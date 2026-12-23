import { focusHeading } from '@/lib/utils'

/** How long the pages reload after a booking or a delete may take. */
const PATIENCE = 8_000

const isLost = () => !document.activeElement || document.activeElement === document.body

const HEADINGS = 'h1, h2, h3, h4'

/** The first heading in an element, unless it is one itself. */
function headingOf(place: Element): HTMLElement | null {
  if (place.matches(HEADINGS)) return place as HTMLElement
  return place.querySelector<HTMLElement>(HEADINGS)
}

/**
 * For an action that may take the control it came from off the page: booking a
 * shift removes its card from "Open shifts", deleting one removes its tile and
 * its bin. Remember the control while it is there, and start the returned watch
 * when the action runs (or its dialog closes). Once the control is gone and
 * focus has dropped to `<body>`, focus goes to the heading of the closest
 * section still there, so a keyboard user carries on from the same place instead
 * of the top of the page.
 *
 * The control usually goes only when the page has reloaded its data, so the
 * watch lasts a while. It never takes focus from anything, and stops as soon as
 * the user presses a key or taps somewhere, or with the function it returns.
 */
export function rememberPlace(control: Element | null): () => () => void {
  if (!control || control === document.body) return () => () => {}
  const places: Element[] = []
  for (let el = control.parentElement; el; el = el.parentElement) places.push(el)

  function settle() {
    if (control!.isConnected || !isLost()) return
    for (const place of places) {
      const heading = place.isConnected ? headingOf(place) : null
      if (!heading) continue
      focusHeading(heading)
      // A hidden heading (in a closed sheet, say) does not take it: on to the next.
      if (!isLost()) return
    }
  }

  return () => {
    const observer = new MutationObserver(settle)
    const timer = setTimeout(stop, PATIENCE)
    function stop() {
      clearTimeout(timer)
      observer.disconnect()
      document.removeEventListener('keydown', stop, true)
      document.removeEventListener('pointerdown', stop, true)
    }
    observer.observe(document.body, { childList: true, subtree: true })
    document.addEventListener('keydown', stop, true)
    document.addEventListener('pointerdown', stop, true)
    settle()
    return stop
  }
}
