import { describe, expect, it } from 'vitest'

import {
  END_OF_DAY_WIRE,
  absToCell,
  addDays,
  availabilityTotals,
  buildAvailabilityPayload,
  cellKey,
  cellToAbs,
  cellsToDates,
  clockHours,
  columnCount,
  dailyDates,
  dailyFromDates,
  dailyTotalHours,
  dayOffset,
  eventDays,
  eventWindow,
  fitDaily,
  formatHour,
  freshState,
  gridAnchor,
  gridHours,
  hasCellsOutside,
  heatLevel,
  hydrateAvailability,
  intervalToDates,
  intervalsToCells,
  localIsoDate,
  parseCellKey,
  payloadToSource,
  sourceCells,
  sourceIntervals,
  stretch,
  wireEnd,
  wireHour,
  type AvailabilityEditState,
  type AvailabilitySource,
} from '../availability-grid'

const DAYS = ['2026-12-04', '2026-12-05', '2026-12-06']
const EVENING = { start: 18, end: 26 } // 18:00–02:00
const DAYTIME = { start: 9, end: 17 }

function state(over: Partial<AvailabilityEditState>): AvailabilityEditState {
  return {
    mode: 'specific_dates',
    cells: new Set(),
    from: 9,
    to: 17,
    excluded: new Set(),
    ...over,
  }
}

function keys(...pairs: [number, number][]): Set<string> {
  return new Set(pairs.map(([c, h]) => cellKey(c, h)))
}

describe('clock', () => {
  it('reads times as hours, the end of day as 24', () => {
    expect(clockHours('18:00:00')).toBe(18)
    expect(clockHours('18:30')).toBe(18.5)
    expect(clockHours('07')).toBe(7)
    expect(clockHours(END_OF_DAY_WIRE)).toBe(24)
  })

  it('writes whole hours, midnight as an end goes out as 23:59:59', () => {
    expect(wireHour(9)).toBe('09:00:00')
    expect(wireHour(26)).toBe('02:00:00')
    expect(wireEnd(24)).toBe(END_OF_DAY_WIRE)
    expect(wireEnd(26)).toBe('02:00:00')
  })

  it('labels hours on a track, an end at midnight as 24:00', () => {
    expect(formatHour(22)).toBe('22:00')
    expect(formatHour(26, true)).toBe('02:00')
    expect(formatHour(24, true)).toBe('24:00')
    expect(formatHour(24)).toBe('00:00')
    expect(formatHour(0, true)).toBe('00:00')
  })
})

describe('dates', () => {
  it('takes the local date, not the UTC one', () => {
    expect(localIsoDate(new Date(2026, 11, 4))).toBe('2026-12-04')
  })

  it('counts days across a month and a clock change', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-29', -1)).toBe('2026-03-28')
    expect(dayOffset('2026-03-28', '2026-03-30')).toBe(2)
    expect(eventDays('2026-12-30', '2027-01-01')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ])
    expect(eventDays('2026-12-02', '2026-12-01')).toEqual([])
  })
})

describe('window and rows', () => {
  it('reads the event window, wrapping one that ends before it starts', () => {
    expect(eventWindow(null, '02:00:00')).toBeNull()
    expect(eventWindow('09:00:00', '17:00:00')).toEqual(DAYTIME)
    expect(eventWindow('18:00:00', '02:00:00')).toEqual(EVENING)
    expect(eventWindow('18:00:00', END_OF_DAY_WIRE)).toEqual({ start: 18, end: 24 })
    // Part hours widen to the whole hour.
    expect(eventWindow('18:30:00', '01:15:00')).toEqual({ start: 18, end: 26 })
  })

  it('anchors columns at midnight unless the window runs past it', () => {
    expect(gridAnchor(null)).toBe(0)
    expect(gridAnchor(DAYTIME)).toBe(0)
    expect(gridAnchor(EVENING)).toBe(10)
    expect(gridAnchor({ start: 22, end: 30 })).toBe(14)
  })

  it('lists the rows in order, after midnight below the evening', () => {
    expect(gridHours(EVENING)).toEqual([18, 19, 20, 21, 22, 23, 0, 1])
    expect(gridHours(DAYTIME)).toEqual([9, 10, 11, 12, 13, 14, 15, 16])
    expect(gridHours(null)).toEqual(Array.from({ length: 24 }, (_, i) => i))
    const full = gridHours(EVENING, true)
    expect(full).toHaveLength(24)
    expect(full[0]).toBe(10)
    expect(full.slice(8, 16)).toEqual([18, 19, 20, 21, 22, 23, 0, 1])
  })
})

describe('cells', () => {
  it('maps a cell to its absolute hour and back', () => {
    expect(cellToAbs(0, 18, 10)).toBe(18)
    expect(cellToAbs(0, 1, 10)).toBe(25)
    expect(cellToAbs(2, 9, 0)).toBe(57)
    expect(absToCell(25, 10, 3)).toEqual({ col: 0, hour: 1 })
    expect(absToCell(9, 10, 3)).toBeNull()
    expect(absToCell(3 * 24 + 10, 10, 3)).toBeNull()
  })

  it('parses keys, refusing nonsense', () => {
    expect(parseCellKey('2-23')).toEqual({ col: 2, hour: 23 })
    expect(parseCellKey('x-1')).toBeNull()
    expect(parseCellKey('1-24')).toBeNull()
  })

  it('counts a column over the shown rows', () => {
    const cells = keys([0, 18], [0, 1], [0, 9], [1, 18])
    expect(columnCount(cells, 0, gridHours(EVENING))).toBe(2)
    expect(columnCount(cells, 0, gridHours(EVENING, true))).toBe(3)
  })

  it('notices cells outside the window', () => {
    expect(hasCellsOutside(keys([0, 18]), EVENING)).toBe(false)
    expect(hasCellsOutside(keys([0, 18], [0, 9]), EVENING)).toBe(true)
    expect(hasCellsOutside(keys([0, 9]), null)).toBe(false)
    expect(hasCellsOutside(new Set(['junk']), EVENING)).toBe(false)
  })
})

describe('saved entries as cells', () => {
  it('reads a stretch as the backend does', () => {
    expect(stretch(0, '18:00:00', '02:00:00')).toEqual([18, 26])
    expect(stretch(1, '09:00:00', END_OF_DAY_WIRE)).toEqual([33, 48])
    expect(stretch(0, null, null)).toEqual([0, 24])
    expect(stretch(0, '20:00:00', null)).toEqual([20, 24])
    expect(stretch(0, null, '03:00:00')).toEqual([0, 3])
  })

  it('puts an evening row and its next morning in the same column', () => {
    const src: AvailabilitySource = {
      availability_type: 'specific_dates',
      available_dates: [{ slot_date: DAYS[0], start_time: '18:00:00', end_time: '01:00:00' }],
    }
    expect(sourceCells(src, DAYS, 10)).toEqual(
      keys([0, 18], [0, 19], [0, 20], [0, 21], [0, 22], [0, 23], [0, 0]),
    )
  })

  it('finds a next-day row, saved under another window, where it belongs', () => {
    // 00:00–02:00 on the second date: the small hours after the first evening.
    const src: AvailabilitySource = {
      availability_type: 'specific_dates',
      available_dates: [{ slot_date: DAYS[1], start_time: '00:00:00', end_time: '02:00:00' }],
    }
    expect(sourceCells(src, DAYS, 10)).toEqual(keys([0, 0], [0, 1]))
    // Without the evening window it is the second calendar day.
    expect(sourceCells(src, DAYS, 0)).toEqual(keys([1, 0], [1, 1]))
  })

  it('repeats a daily window on every column, from the evening before', () => {
    const src: AvailabilitySource = {
      availability_type: 'time_range',
      default_start_time: '22:00:00',
      default_end_time: '02:00:00',
    }
    const intervals = sourceIntervals(src, DAYS)
    expect(intervals).toHaveLength(DAYS.length + 2)
    const cells = sourceCells(src, DAYS, 10)
    for (let col = 0; col < DAYS.length; col += 1) {
      expect(columnCount(cells, col, gridHours(EVENING))).toBe(4)
    }
    // Calendar-day columns: the first morning comes from the evening before.
    expect(columnCount(sourceCells(src, DAYS, 0), 0, gridHours(null))).toBe(4)
  })

  it('marks everything for no limit', () => {
    expect(sourceIntervals({ availability_type: 'fully_available' }, DAYS)).toBe('always')
    expect(sourceIntervals({ availability_type: 'time_range' }, DAYS)).toBe('always')
    expect(intervalsToCells('always', 2, 10).size).toBe(48)
  })

  it('has nothing without days, and touches part hours', () => {
    expect(sourceIntervals({ availability_type: 'specific_dates', available_dates: [] }, [])).toEqual(
      [],
    )
    expect(intervalsToCells([[9.5, 10.25]], 1, 0)).toEqual(keys([0, 9], [0, 10]))
  })
})

describe('heat', () => {
  it('grades the share of the shown hours', () => {
    expect(heatLevel(0, 8)).toBe(0)
    expect(heatLevel(2, 0)).toBe(0)
    expect(heatLevel(2, 8)).toBe(1)
    expect(heatLevel(3, 8)).toBe(2)
    expect(heatLevel(6, 8)).toBe(3)
    expect(heatLevel(8, 8)).toBe(3)
  })
})

describe('cells as rows', () => {
  it('saves an evening run as one row on the column date', () => {
    const cells = keys([0, 18], [0, 19], [0, 20], [0, 21], [0, 22], [0, 23], [0, 0], [0, 1])
    expect(cellsToDates(cells, DAYS, 10)).toEqual([
      { date: DAYS[0], start_time: '18:00:00', end_time: '02:00:00' },
    ])
  })

  it('splits runs at gaps and at column edges', () => {
    // Column 0: 18–20 and 23–01; column 1 starts at 10, right after column 0's 09.
    const cells = keys([0, 18], [0, 19], [0, 23], [0, 0], [0, 9], [1, 10])
    expect(cellsToDates(cells, DAYS, 10)).toEqual([
      { date: DAYS[0], start_time: '18:00:00', end_time: '20:00:00' },
      { date: DAYS[0], start_time: '23:00:00', end_time: '01:00:00' },
      { date: DAYS[1], start_time: '09:00:00', end_time: '10:00:00' },
      { date: DAYS[1], start_time: '10:00:00', end_time: '11:00:00' },
    ])
  })

  it('starts a run after midnight on the next date', () => {
    expect(cellsToDates(keys([0, 0], [0, 1]), DAYS, 10)).toEqual([
      { date: DAYS[1], start_time: '00:00:00', end_time: '02:00:00' },
    ])
  })

  it('ends a run at midnight with 23:59:59, a whole day without times', () => {
    expect(cellsToDates(keys([0, 22], [0, 23]), DAYS, 0)).toEqual([
      { date: DAYS[0], start_time: '22:00:00', end_time: END_OF_DAY_WIRE },
    ])
    const all = intervalsToCells('always', 1, 0)
    expect(cellsToDates(all, DAYS, 0)).toEqual([{ date: DAYS[0] }])
  })

  it('splits 24 hours from another hour at midnight', () => {
    expect(intervalToDates(10, 34, DAYS)).toEqual([
      { date: DAYS[0], start_time: '10:00:00', end_time: END_OF_DAY_WIRE },
      { date: DAYS[1], start_time: '00:00:00', end_time: '10:00:00' },
    ])
  })

  it('drops keys outside the columns', () => {
    expect(cellsToDates(new Set(['5-9', 'junk']), DAYS, 0)).toEqual([])
  })

  it('reads back what it saves', () => {
    const cells = keys([0, 18], [0, 19], [0, 0], [1, 22], [1, 23], [1, 0], [1, 1], [2, 12])
    const src = payloadToSource({
      availability_type: 'specific_dates',
      dates: cellsToDates(cells, DAYS, 10),
    })
    expect(sourceCells(src, DAYS, 10)).toEqual(cells)
  })
})

describe('daily window', () => {
  it('writes one stretch per remaining day, wrapping past midnight', () => {
    expect(dailyDates(22, 26, new Set([1]), DAYS)).toEqual([
      { date: DAYS[0], start_time: '22:00:00', end_time: '02:00:00' },
      { date: DAYS[2], start_time: '22:00:00', end_time: '02:00:00' },
    ])
    // After midnight on the track: on the next date.
    expect(dailyDates(25, 27, new Set([1, 2]), DAYS)).toEqual([
      { date: DAYS[1], start_time: '01:00:00', end_time: '03:00:00' },
    ])
  })

  it('totals hours times days', () => {
    expect(dailyTotalHours(22, 26, 3)).toBe(12)
    expect(dailyTotalHours(9, 9, 3)).toBe(0)
    expect(dailyTotalHours(9, 17, -1)).toBe(0)
  })

  it('fits a window on the track, wrapping and shifting as needed', () => {
    expect(fitDaily(22, 2, 10)).toEqual({ from: 22, to: 26, trackStart: 10 })
    expect(fitDaily(1, 3, 10)).toEqual({ from: 25, to: 27, trackStart: 10 })
    expect(fitDaily(16, 20, 10)).toEqual({ from: 16, to: 20, trackStart: 10 })
    expect(fitDaily(9, 17, 0)).toEqual({ from: 9, to: 17, trackStart: 0 })
    expect(fitDaily(18, 24, 0)).toEqual({ from: 18, to: 24, trackStart: 0 })
  })

  it('gives a window saved under another one a track of its own', () => {
    // 09–17 does not fit 10…34: it crosses the anchor.
    expect(fitDaily(9, 17, 10)).toEqual({ from: 9, to: 17, trackStart: 0 })
    // 22–02 does not fit a midnight track.
    expect(fitDaily(22, 2, 0)).toEqual({ from: 22, to: 26, trackStart: 12 })
  })

  it('keeps 24 hours whole', () => {
    expect(fitDaily(10, 10, 10)).toEqual({ from: 10, to: 34, trackStart: 10 })
    expect(fitDaily(0, 24, 10)).toEqual({ from: 0, to: 24, trackStart: 0 })
  })
})

describe('hydrate', () => {
  it('starts inside the event window when nothing is saved', () => {
    expect(hydrateAvailability(null, DAYS, EVENING)).toMatchObject({
      mode: 'specific_dates',
      from: 18,
      to: 26,
      trackStart: 10,
    })
    expect(freshState(null)).toMatchObject({ from: 9, to: 17, trackStart: 0 })
  })

  it('reads fully available', () => {
    const h = hydrateAvailability({ availability_type: 'fully_available' }, DAYS, EVENING)
    expect(h.mode).toBe('fully_available')
  })

  it('reads a wrapped daily window', () => {
    const h = hydrateAvailability(
      { availability_type: 'time_range', default_start_time: '22:00:00', default_end_time: '02:00:00' },
      DAYS,
      EVENING,
    )
    expect(h).toMatchObject({ mode: 'time_range', from: 22, to: 26, trackStart: 10 })
  })

  it('reads an open-ended daily window up to midnight', () => {
    const h = hydrateAvailability(
      { availability_type: 'time_range', default_start_time: '18:00:00' },
      DAYS,
      null,
    )
    expect(h).toMatchObject({ mode: 'time_range', from: 18, to: 24, trackStart: 0 })
  })

  it('reads identical rows per date as a daily window with days left out', () => {
    const src: AvailabilitySource = {
      availability_type: 'specific_dates',
      available_dates: [DAYS[0], DAYS[2]].map((d) => ({
        slot_date: d,
        start_time: '22:00:00',
        end_time: '02:00:00',
      })),
    }
    const h = hydrateAvailability(src, DAYS, EVENING)
    expect(h.mode).toBe('time_range')
    expect(h).toMatchObject({ from: 22, to: 26 })
    expect([...h.excluded]).toEqual([1])
  })

  it('reads small-hours rows on the next dates as a daily window', () => {
    const dates = dailyDates(25, 27, new Set([0]), DAYS)
    const back = dailyFromDates(
      dates.map((d) => ({ slot_date: d.date, start_time: d.start_time, end_time: d.end_time })),
      DAYS,
      10,
    )
    expect(back).toMatchObject({ from: 25, to: 27 })
    expect([...back!.excluded]).toEqual([0])
  })

  it('paints anything else', () => {
    const src: AvailabilitySource = {
      availability_type: 'specific_dates',
      available_dates: [
        { slot_date: DAYS[0], start_time: '18:00:00', end_time: '20:00:00' },
        { slot_date: DAYS[1], start_time: '19:00:00', end_time: '20:00:00' },
      ],
    }
    const h = hydrateAvailability(src, DAYS, EVENING)
    expect(h.mode).toBe('specific_dates')
    expect(h.cells).toEqual(keys([0, 18], [0, 19], [1, 19]))
  })

  it('does not read odd rows as daily', () => {
    expect(dailyFromDates([], DAYS, 0)).toBeNull()
    expect(dailyFromDates([{ slot_date: DAYS[0] }], DAYS, 0)).toBeNull()
    const row = { slot_date: DAYS[0], start_time: '09:00:00', end_time: '17:00:00' }
    expect(dailyFromDates([row], [], 0)).toBeNull()
    expect(dailyFromDates([row, row], DAYS, 0)).toBeNull()
    // A date outside the columns would be lost.
    expect(dailyFromDates([{ ...row, slot_date: '2027-01-01' }], DAYS, 0)).toBeNull()
    // 24 hours from 10:00 is saved back as two rows a day.
    expect(
      dailyFromDates([{ slot_date: DAYS[0], start_time: '10:00:00', end_time: '10:00:00' }], DAYS, 10),
    ).toBeNull()
  })
})

describe('payload', () => {
  it('sends fully available without dates', () => {
    expect(buildAvailabilityPayload(state({ mode: 'fully_available' }), DAYS, 0)).toEqual({
      availability_type: 'fully_available',
      dates: [],
    })
  })

  it('sends a wrapped daily window as start %24 / end %24', () => {
    expect(buildAvailabilityPayload(state({ mode: 'time_range', from: 22, to: 26 }), DAYS, 10)).toEqual(
      {
        availability_type: 'time_range',
        default_start_time: '22:00:00',
        default_end_time: '02:00:00',
        dates: [],
      },
    )
    expect(
      buildAvailabilityPayload(state({ mode: 'time_range', from: 18, to: 24 }), DAYS, 0),
    ).toMatchObject({ default_start_time: '18:00:00', default_end_time: END_OF_DAY_WIRE })
  })

  it('sends 24 hours as the whole day', () => {
    expect(
      buildAvailabilityPayload(state({ mode: 'time_range', from: 10, to: 34 }), DAYS, 10),
    ).toMatchObject({ default_start_time: '00:00:00', default_end_time: END_OF_DAY_WIRE })
  })

  it('sends a daily window with days left out as rows', () => {
    const p = buildAvailabilityPayload(
      state({ mode: 'time_range', from: 22, to: 26, excluded: new Set([0, 2]) }),
      DAYS,
      10,
    )
    expect(p).toEqual({
      availability_type: 'specific_dates',
      dates: [{ date: DAYS[1], start_time: '22:00:00', end_time: '02:00:00' }],
    })
  })

  it('sends painted cells as rows', () => {
    const p = buildAvailabilityPayload(state({ cells: keys([0, 23], [0, 0]) }), DAYS, 10)
    expect(p.dates).toEqual([{ date: DAYS[0], start_time: '23:00:00', end_time: '01:00:00' }])
  })

  it('round-trips through hydration', () => {
    const edits: AvailabilityEditState[] = [
      state({ mode: 'time_range', from: 22, to: 26 }),
      state({ mode: 'time_range', from: 25, to: 27, excluded: new Set([1]) }),
      state({ cells: keys([0, 18], [0, 1], [2, 20]) }),
    ]
    for (const edit of edits) {
      const p = buildAvailabilityPayload(edit, DAYS, 10)
      const h = hydrateAvailability(payloadToSource(p), DAYS, EVENING)
      expect(buildAvailabilityPayload(h, DAYS, 10)).toEqual(p)
    }
  })
})

describe('totals', () => {
  it('counts hours and days per mode', () => {
    expect(availabilityTotals(state({ mode: 'fully_available' }), 3, 8)).toEqual({
      hours: 24,
      days: 3,
    })
    expect(
      availabilityTotals(state({ mode: 'time_range', from: 22, to: 26, excluded: new Set([1]) }), 3, 8),
    ).toEqual({ hours: 8, days: 2 })
    expect(
      availabilityTotals(state({ cells: new Set([...keys([0, 23], [0, 0], [2, 18]), 'junk']) }), 3, 8),
    ).toEqual({ hours: 3, days: 2 })
  })
})
