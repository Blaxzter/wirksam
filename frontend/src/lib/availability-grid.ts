/**
 * The arithmetic of the availability page, in one place so the paint grid, the
 * daily window, the summary and the team heatmap agree (#85).
 *
 * Times carry no zone, as on the backend: they are read on the event's wall
 * clock. A pair whose end is at or before its start runs past midnight into the
 * next day, and `23:59:59` (what the page sends for hour 24) means midnight.
 *
 * Everything is counted in **absolute hours** from 00:00 of the event's first
 * day. A grid column is one event day, and its rows run from the column's
 * `anchor` over 24 hours: with an evening window (18:00–02:00) the anchor sits
 * in the afternoon, so the rows after midnight are the next morning of the same
 * column. Without a wrapping window the anchor is 0 and a column is a calendar
 * day, as before. A cell is keyed `"<column>-<clock hour>"`; inside one column a
 * clock hour appears once, so the key and the absolute hour map one to one.
 *
 * See docs/plans/2026-11-29-availability-in-use.md.
 */

export type AvailabilityMode = 'fully_available' | 'specific_dates' | 'time_range'

/** `dt.time` cannot say 24:00, so the end of a day goes on the wire as this. */
export const END_OF_DAY_WIRE = '23:59:59'

const DAY = 24
const MS_PER_DAY = 86_400_000

/** The event's daily window in whole hours: `start` 0–23, `end` in `(start, start + 24]`. */
export interface GridWindow {
  start: number
  end: number
}

/** `[start, end)` in absolute hours. */
export type Interval = [number, number]

/** One saved stretch, as the API reads it. */
export interface AvailabilityDateEntry {
  slot_date: string
  start_time?: string | null
  end_time?: string | null
}

/** What a saved (or about to be saved) availability says, as far as the grid cares. */
export interface AvailabilitySource {
  availability_type: AvailabilityMode
  default_start_time?: string | null
  default_end_time?: string | null
  available_dates?: AvailabilityDateEntry[] | null
}

/** One stretch as the API takes it. */
export interface PayloadDate {
  date: string
  start_time?: string
  end_time?: string
}

export interface AvailabilityPayload {
  availability_type: AvailabilityMode
  default_start_time?: string
  default_end_time?: string
  dates: PayloadDate[]
}

/**
 * The page's edit state. `from` and `to` are hours on the daily slider's track,
 * which starts at `trackStart`: `22` and `26` say 22:00–02:00.
 */
export interface AvailabilityEditState {
  mode: AvailabilityMode
  cells: Set<string>
  from: number
  to: number
  excluded: Set<number>
}

export interface HydratedAvailability extends AvailabilityEditState {
  trackStart: number
}

export interface DailyRange {
  from: number
  to: number
  trackStart: number
}

const mod = (n: number, m: number) => ((n % m) + m) % m
const pad = (n: number) => String(n).padStart(2, '0')

// ── Clock ───────────────────────────────────────────────────────────────────

/** `HH:MM[:SS]` as hours; `23:59:59` is 24 (midnight at the end of the day). */
export function clockHours(time: string): number {
  if (time.startsWith(END_OF_DAY_WIRE)) return DAY
  const [h, m = '0', s = '0'] = time.split(':')
  return Number(h) + Number(m) / 60 + Number.parseFloat(s) / 3600
}

/** A whole hour as a wire start time (taken modulo 24). */
export function wireHour(hour: number): string {
  return `${pad(mod(hour, DAY))}:00:00`
}

/** A whole hour as a wire end time: midnight goes out as `23:59:59`. */
export function wireEnd(hour: number): string {
  return mod(hour, DAY) === 0 ? END_OF_DAY_WIRE : wireHour(hour)
}

/** `HH:00` for an hour on a track; an end at midnight reads `24:00`. */
export function formatHour(hour: number, end = false): string {
  if (end && hour > 0 && mod(hour, DAY) === 0) return '24:00'
  return `${pad(mod(hour, DAY))}:00`
}

// ── Dates ───────────────────────────────────────────────────────────────────

/** The local calendar date of `d` (not `toISOString`, which is UTC and a day early east of it). */
export function localIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function utcMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

function utcIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

export function addDays(iso: string, days: number): string {
  return utcIso(utcMs(iso) + days * MS_PER_DAY)
}

/** Whole days from `from` to `to`. */
export function dayOffset(from: string, to: string): number {
  return Math.round((utcMs(to) - utcMs(from)) / MS_PER_DAY)
}

/** Every date from `start` to `end`, both included. */
export function eventDays(start: string, end: string): string[] {
  const n = dayOffset(start, end)
  return Array.from({ length: Math.max(0, n + 1) }, (_, i) => addDays(start, i))
}

// ── Window and rows ─────────────────────────────────────────────────────────

/** The event's default window, or `null` without one. `18:00`–`02:00` is `{18, 26}`. */
export function eventWindow(
  start: string | null | undefined,
  end: string | null | undefined,
): GridWindow | null {
  if (!start || !end) return null
  const s = mod(Math.floor(clockHours(start)), DAY)
  let e = Math.ceil(clockHours(end))
  if (e <= s) e += DAY
  return { start: s, end: e }
}

/**
 * Where a column's 24 rows start. 0 (a calendar day) unless the window runs
 * past midnight; then the middle of the hours outside it, so the full-day view
 * of an evening event shows the afternoon before and the morning after.
 */
export function gridAnchor(window: GridWindow | null): number {
  if (!window || window.end <= DAY) return 0
  return Math.floor((window.end - DAY + window.start) / 2)
}

/** The clock hours a column shows, top to bottom: the window, or all 24 from the anchor. */
export function gridHours(window: GridWindow | null, fullDay = false): number[] {
  if (!window || fullDay) {
    const anchor = gridAnchor(window)
    return Array.from({ length: DAY }, (_, i) => mod(anchor + i, DAY))
  }
  return Array.from({ length: window.end - window.start }, (_, i) => mod(window.start + i, DAY))
}

// ── Cells ───────────────────────────────────────────────────────────────────

export const cellKey = (col: number, hour: number) => `${col}-${hour}`

export function parseCellKey(key: string): { col: number; hour: number } | null {
  const [c, h] = key.split('-').map(Number)
  if (!Number.isInteger(c) || !Number.isInteger(h) || c < 0 || h < 0 || h >= DAY) return null
  return { col: c, hour: h }
}

/** The absolute hour a cell starts at. */
export function cellToAbs(col: number, hour: number, anchor: number): number {
  return col * DAY + anchor + mod(hour - anchor, DAY)
}

/** The cell an absolute hour falls in, or `null` outside the grid's columns. */
export function absToCell(
  abs: number,
  anchor: number,
  dayCount: number,
): { col: number; hour: number } | null {
  const col = Math.floor((abs - anchor) / DAY)
  if (col < 0 || col >= dayCount) return null
  return { col, hour: mod(abs, DAY) }
}

/** How many of a column's `hours` are marked. */
export function columnCount(cells: Set<string>, col: number, hours: number[]): number {
  return hours.filter((h) => cells.has(cellKey(col, h))).length
}

/** Whether any marked cell lies outside the window's rows. */
export function hasCellsOutside(cells: Set<string>, window: GridWindow | null): boolean {
  if (!window) return false
  const inside = new Set(gridHours(window))
  for (const key of cells) {
    const c = parseCellKey(key)
    if (c && !inside.has(c.hour)) return true
  }
  return false
}

// ── Saved entries → intervals → cells ───────────────────────────────────────

/** A stretch of day `day` (an offset from the first event day), as the backend reads it. */
export function stretch(day: number, start?: string | null, end?: string | null): Interval {
  const s = start ? clockHours(start) : 0
  let e = end ? clockHours(end) : DAY
  if (start && end && e <= s) e += DAY
  return [day * DAY + s, day * DAY + e]
}

/** The stretches a source is available in; `'always'` for no limit at all. */
export function sourceIntervals(src: AvailabilitySource, days: string[]): Interval[] | 'always' {
  if (src.availability_type === 'fully_available') return 'always'
  if (src.availability_type === 'time_range') {
    const { default_start_time: s, default_end_time: e } = src
    if (!s && !e) return 'always'
    // From the day before: an evening window reaches into the first day.
    return Array.from({ length: days.length + 2 }, (_, i) => stretch(i - 1, s, e))
  }
  if (days.length === 0) return []
  return (src.available_dates ?? []).map((d) =>
    stretch(dayOffset(days[0], d.slot_date), d.start_time, d.end_time),
  )
}

/** The cells (all 24 rows of every column) the intervals touch. */
export function intervalsToCells(
  intervals: Interval[] | 'always',
  dayCount: number,
  anchor: number,
): Set<string> {
  const out = new Set<string>()
  if (intervals === 'always') {
    for (let col = 0; col < dayCount; col += 1) {
      for (let h = 0; h < DAY; h += 1) out.add(cellKey(col, h))
    }
    return out
  }
  for (const [s, e] of intervals) {
    for (let abs = Math.floor(s); abs < Math.ceil(e); abs += 1) {
      const c = absToCell(abs, anchor, dayCount)
      if (c) out.add(cellKey(c.col, c.hour))
    }
  }
  return out
}

export function sourceCells(src: AvailabilitySource, days: string[], anchor: number): Set<string> {
  return intervalsToCells(sourceIntervals(src, days), days.length, anchor)
}

/** 0–3 for the heatmap: none, under a third, under two thirds, more of the shown hours. */
export function heatLevel(count: number, rows: number): 0 | 1 | 2 | 3 {
  if (count <= 0 || rows <= 0) return 0
  const share = count / rows
  if (share >= 2 / 3) return 3
  if (share >= 1 / 3) return 2
  return 1
}

// ── Intervals → payload ─────────────────────────────────────────────────────

/**
 * An absolute stretch of whole hours (at most 24) as rows: one row on the date
 * it starts, even if it runs past midnight; the whole calendar day as a row
 * without times; 24 hours from another hour split at midnight, since a row
 * whose start equals its end is refused.
 */
export function intervalToDates(start: number, end: number, days: string[]): PayloadDate[] {
  const k = Math.floor(start / DAY)
  const date = addDays(days[0], k)
  const s = start - k * DAY
  const e = end - k * DAY
  if (s === 0 && e === DAY) return [{ date }]
  if (e - s >= DAY) {
    return [
      { date, start_time: wireHour(s), end_time: END_OF_DAY_WIRE },
      { date: addDays(days[0], k + 1), start_time: wireHour(0), end_time: wireEnd(e - DAY) },
    ]
  }
  return [{ date, start_time: wireHour(s), end_time: wireEnd(e) }]
}

/** Painted cells as rows: one per unbroken run inside a column. */
export function cellsToDates(cells: Set<string>, days: string[], anchor: number): PayloadDate[] {
  const hours = [...cells]
    .map(parseCellKey)
    .filter((c): c is { col: number; hour: number } => !!c && c.col < days.length)
    .map((c) => cellToAbs(c.col, c.hour, anchor))
    .sort((a, b) => a - b)
  const column = (abs: number) => Math.floor((abs - anchor) / DAY)
  const out: PayloadDate[] = []
  let i = 0
  while (i < hours.length) {
    let j = i
    while (
      j + 1 < hours.length &&
      hours[j + 1] === hours[j] + 1 &&
      column(hours[j + 1]) === column(hours[i])
    ) {
      j += 1
    }
    out.push(...intervalToDates(hours[i], hours[j] + 1, days))
    i = j + 1
  }
  return out
}

/** A daily window with some days left out, one stretch per remaining column. */
export function dailyDates(
  from: number,
  to: number,
  excluded: Set<number>,
  days: string[],
): PayloadDate[] {
  const out: PayloadDate[] = []
  for (let col = 0; col < days.length; col += 1) {
    if (excluded.has(col)) continue
    out.push(...intervalToDates(col * DAY + from, col * DAY + to, days))
  }
  return out
}

/** Hours of a daily window times the days it applies to. */
export function dailyTotalHours(from: number, to: number, enabledDays: number): number {
  return Math.max(0, to - from) * Math.max(0, enabledDays)
}

// ── The daily slider ────────────────────────────────────────────────────────

/**
 * Put a daily window (clock hours; an end at or before the start wraps) on a
 * slider track of 24 hours from `anchor`. A window that does not fit there, one
 * saved under another event window, gets a track of its own.
 */
export function fitDaily(start: number, end: number, anchor: number): DailyRange {
  let len = end - start
  if (len <= 0) len += DAY
  len = Math.min(len, DAY)
  const place = (track: number): DailyRange => {
    const from = track + mod(start - track, DAY)
    return { from, to: from + len, trackStart: track }
  }
  const atAnchor = place(anchor)
  if (atAnchor.to <= anchor + DAY) return atAnchor
  const s = mod(start, DAY)
  return place(len >= DAY ? s : gridAnchor({ start: s, end: s + len }))
}

// ── Hydrate and save ────────────────────────────────────────────────────────

/** What the page starts with when nothing is saved: inside the event's window. */
export function freshState(window: GridWindow | null): HydratedAvailability {
  return {
    mode: 'specific_dates',
    cells: new Set(),
    from: window ? window.start : 9,
    to: window ? window.end : 17,
    excluded: new Set(),
    trackStart: gridAnchor(window),
  }
}

/**
 * A specific_dates availability that is one identical stretch per date, as a
 * daily window with the missing days left out — the way the daily editor saves
 * it. `null` when it is anything else.
 */
export function dailyFromDates(
  entries: AvailabilityDateEntry[] | null | undefined,
  days: string[],
  anchor: number,
): (DailyRange & { excluded: Set<number> }) | null {
  if (!entries?.length || days.length === 0) return null
  const { start_time: start, end_time: end } = entries[0]
  if (!start || !end) return null
  if (entries.some((e) => e.start_time !== start || e.end_time !== end)) return null
  const dates = new Set(entries.map((e) => e.slot_date))
  if (dates.size !== entries.length) return null

  const fit = fitDaily(Math.floor(clockHours(start)), Math.ceil(clockHours(end)), anchor)
  // A stretch starting after midnight sits on the next date of its column.
  const shift = Math.floor(fit.from / DAY)
  const excluded = new Set<number>()
  let matched = 0
  days.forEach((day, col) => {
    if (dates.has(addDays(day, shift))) matched += 1
    else excluded.add(col)
  })
  if (matched !== dates.size) return null
  // Would not be saved back the same way (a 24-hour stretch is split in two).
  const back = dailyDates(fit.from, fit.to, excluded, days)
  if (back.length !== entries.length) return null
  return { ...fit, excluded }
}

/** The edit state for a saved availability (or none). */
export function hydrateAvailability(
  server: AvailabilitySource | null,
  days: string[],
  window: GridWindow | null,
): HydratedAvailability {
  const fresh = freshState(window)
  if (!server) return fresh
  const anchor = fresh.trackStart

  if (server.availability_type === 'fully_available') {
    return { ...fresh, mode: 'fully_available' }
  }
  if (server.availability_type === 'time_range') {
    const start = Math.floor(clockHours(server.default_start_time ?? '00:00'))
    const end = Math.ceil(clockHours(server.default_end_time ?? END_OF_DAY_WIRE))
    return { ...fresh, mode: 'time_range', ...fitDaily(start, end, anchor) }
  }
  const daily = dailyFromDates(server.available_dates, days, anchor)
  if (daily) return { ...fresh, mode: 'time_range', ...daily }
  return { ...fresh, cells: sourceCells(server, days, anchor) }
}

/** What to send for the edit state. */
export function buildAvailabilityPayload(
  state: AvailabilityEditState,
  days: string[],
  anchor: number,
): AvailabilityPayload {
  if (state.mode === 'fully_available') return { availability_type: 'fully_available', dates: [] }
  if (state.mode === 'time_range') {
    // Some days left out: say exactly which, as one stretch per remaining day.
    if (state.excluded.size > 0) {
      return {
        availability_type: 'specific_dates',
        dates: dailyDates(state.from, state.to, state.excluded, days),
      }
    }
    // All 24 hours: the same as the whole calendar day, and a start equal to
    // the end would be refused.
    const allDay = state.to - state.from >= DAY
    return {
      availability_type: 'time_range',
      default_start_time: allDay ? wireHour(0) : wireHour(state.from),
      default_end_time: allDay ? END_OF_DAY_WIRE : wireEnd(state.to),
      dates: [],
    }
  }
  return { availability_type: 'specific_dates', dates: cellsToDates(state.cells, days, anchor) }
}

/** A payload read back as a source, to show unsaved edits like saved ones. */
export function payloadToSource(payload: AvailabilityPayload): AvailabilitySource {
  return {
    availability_type: payload.availability_type,
    default_start_time: payload.default_start_time ?? null,
    default_end_time: payload.default_end_time ?? null,
    available_dates: payload.dates.map((d) => ({
      slot_date: d.date,
      start_time: d.start_time ?? null,
      end_time: d.end_time ?? null,
    })),
  }
}

/** The summary chip: hours and days. */
export function availabilityTotals(
  state: AvailabilityEditState,
  dayCount: number,
  rows: number,
): { hours: number; days: number } {
  if (state.mode === 'fully_available') return { hours: rows * dayCount, days: dayCount }
  if (state.mode === 'time_range') {
    const enabled = Math.max(0, dayCount - state.excluded.size)
    return { hours: dailyTotalHours(state.from, state.to, enabled), days: enabled }
  }
  const cols = new Set<number>()
  let hours = 0
  for (const key of state.cells) {
    const c = parseCellKey(key)
    if (!c) continue
    hours += 1
    cols.add(c.col)
  }
  return { hours, days: cols.size }
}
