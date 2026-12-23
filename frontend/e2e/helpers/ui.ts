import { type Locator, type Page, expect } from '@playwright/test'

/**
 * Pick a date from a shadcn-vue/reka-ui DatePicker (popover calendar).
 * @param trigger - locator for the DatePicker trigger button
 * @param dateStr - ISO date string, e.g. "2026-06-10"
 */
export async function pickDate(trigger: Locator, dateStr: string) {
  const [yearStr, monthStr, dayStr] = dateStr.split('-')
  const month = parseInt(monthStr, 10)
  const day = parseInt(dayStr, 10)

  const page = trigger.page()
  const calendar = page.locator('[data-slot="calendar"]')

  // A picker opened a moment ago is still mounted while its popover animates
  // out, and two calendars in the DOM make every locator below ambiguous.
  // Picking a start date and then an end date is exactly that case.
  await expect(calendar).toHaveCount(0)

  // Open the popover; the calendar appears inside it
  await trigger.click()
  await expect(calendar).toHaveCount(1)

  // Navigate via the native <select> dropdowns. The year first: months without
  // a day that may be chosen cannot be picked, and which those are depends on it.
  const selects = calendar.locator('select')
  await selects.last().selectOption(yearStr)
  await selects.first().selectOption(String(month))

  // Click the day cell (exclude outside-view days from adjacent months)
  await calendar
    .locator('[data-slot="calendar-cell-trigger"]:not([data-outside-view])')
    .getByText(String(day), { exact: true })
    .click()
}

/**
 * Pick an option from a shadcn-vue/reka-ui Select.
 * Its list is portalled to the body, so the option is found on the page, not
 * under the trigger; waits for the list to close so the next step starts clean.
 * @param trigger - locator for the Select trigger (`role="combobox"`)
 * @param name - the option's visible text
 */
export async function pickOption(trigger: Locator, name: string | RegExp) {
  await trigger.click()
  const listbox = trigger.page().getByRole('listbox')
  await listbox.getByRole('option', { name, exact: typeof name === 'string' }).click()
  await expect(listbox).toHaveCount(0)
}

/**
 * Fill and send the password confirmation in front of a critical admin action
 * (`CriticalConfirmFields` inside whatever dialog is open). Under the header
 * bypass there is no session to hold the 10-minute grace, so the password
 * field is always there.
 * @param page - the page with the dialog open
 * @param reason - why, at least 3 characters; it ends up in the admin log
 * @param password - the admin's password (`E2E_ADMIN_PASSWORD` for the worker admin)
 */
export async function confirmCritical(
  page: Page,
  { reason, password }: { reason: string; password: string },
) {
  const dialog = page.getByRole('dialog')
  await dialog.getByTestId('critical-confirm-reason').fill(reason)
  const field = dialog.getByTestId('critical-confirm-password')
  await expect(field).toBeVisible()
  await field.fill(password)
  await dialog.getByTestId('critical-confirm-submit').click()
}
