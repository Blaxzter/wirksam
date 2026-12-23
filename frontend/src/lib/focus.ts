/**
 * The first checkbox in `root` that can be ticked: a table's header box, or
 * the first row's. Where a table's own controls send focus back to once
 * something that held it has gone.
 */
export function firstCheckbox(root: Element | null | undefined): HTMLElement | null {
  return root?.querySelector<HTMLElement>('[role="checkbox"]:not([disabled])') ?? null
}

/**
 * Nothing the user could act on has focus any more, because the control that
 * had it is disabled, hidden or gone, or sits in a dialog that is closing. (A
 * dialog that loses its focused control takes focus itself, so its own panel
 * counts as lost too.) Only then may a finished action move focus; somebody who
 * has gone on to something else keeps theirs.
 */
export function focusIsLost(): boolean {
  const active = document.activeElement
  if (!active || active === document.body) return true
  // The browser lets go of a hidden or disabled control only at its next frame.
  if (active.checkVisibility?.() === false || active.matches(':disabled')) return true
  return (
    active.matches('[role="dialog"]') || !!active.closest('[role="dialog"][data-state="closed"]')
  )
}
