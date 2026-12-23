import { nextTick } from 'vue'

/**
 * Gives focus back to the submit button after a refused attempt.
 *
 * The button is disabled while the request runs, and a browser takes focus away
 * from a control that is disabled: a keyboard user who pressed it would start
 * over at the top of the page. Whoever submitted with Enter from a field still
 * has focus there, and keeps it. Call it after `busy` is back to false.
 */
export async function refocusSubmit(form: HTMLFormElement | null): Promise<void> {
  await nextTick()
  const active = document.activeElement
  if (active && active !== document.body) return
  form?.querySelector<HTMLElement>('[type="submit"]')?.focus()
}
