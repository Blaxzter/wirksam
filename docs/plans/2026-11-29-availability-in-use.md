# Availability in use: requests, assignment, help calls (#85 included)

## Problem

Members can say when they are available for an event (`user_availabilities`,
the "Verfügbarkeit" page), and the event admins can look at a heatmap of it.
Nothing else reads it. The member picker, the "shift starts soon with places
open" alert and booking itself all ignore it, so filling it in earns the
volunteer nothing, and the organisers still phone around when a stand is
overwhelmed.

On top of that the availability grid cannot express an evening that runs past
midnight (#85): an event window of 18:00–02:00 is refused, and so is a daily
window of 22:00–02:00.

## The primitive: who is free

Everything below rests on one question: **who in this event is free between
`start` and `end`?** `app/logic/availability.py` answers it for a list of
members at once. A member is described by:

| Field | Meaning |
|---|---|
| `coverage` | `full` (their availability covers the whole interval), `partial` (some of it), `none` (they said they are available, not then), `unknown` (they registered no availability) |
| `busy_with` | the confirmed shift, of any event, that overlaps the interval, or none (`booking_conflicts`, so zones count) |
| `open_for_assignment` | they ticked "you may put me on shifts" ("frei zur Zuordnung") |
| `may_book` | the task's team requirement lets them book |
| `booked_minutes` | minutes already booked in this event, for fairness |

"Free" means `coverage in (full, partial)`, `busy_with is None` and
`may_book`. List guests are never candidates (they have no account to answer
with), and sandbox members only in their own sandbox.

### Availability as intervals

An availability row turns into naive wall-clock intervals in the event's zone:

- `fully_available`: always.
- `time_range`: `default_start_time`–`default_end_time` on every day from the
  day before the event to its last day (the day before, for a window that
  crosses midnight into the first day).
- `specific_dates`: per row, the whole `slot_date`, or `start_time`–`end_time`
  on it.

**Overnight (#85).** As for shifts, an end at or before the start means "the
next day" (`work_hours.shift_ends_at`, `booking_conflicts.shift_interval`).
`23:59:59` is still read as the end of the day. The schemas drop their
`start < end` rules (they only refuse `start == end`), and so does the event's
default window. The grid (below) stores an evening column's hours after
midnight as one row on the evening's date, `18:00–02:00`, not as a second row on
the next day, so a column is one night.

## Use cases

### 1. Help call from a stand ("Land unter")

Someone at a task taps **Hilfe anfordern**: how many people (1–10), for how
long (30 minutes to 8 hours, from now), and a short note (≤ 300 characters).

- The call creates an ordinary **shift** on the task, from now (rounded down to
  five minutes) for that long, with `max_bookings` = the number asked for, and a
  `help_requests` row pointing at it. A shift, not a special booking, because
  then hours, vouchers, reminders, the roster, the print and the capacity lock
  all work as they do for any shift. People who help, work, and earn like
  anybody else on that task.
- It goes to the members who are **free** for that interval (above), at most
  50, best coverage first, then fewest minutes booked. A member without any
  availability only gets it if the caller ticks "also ask people who have not
  entered their availability". The caller is never asked. Each recipient is a
  `help_request_recipients` row, so we know who was asked, and the notice is
  `help.requested` (push and Telegram by default: mail is too slow for this).
- **Zusagen** books the shift for the recipient through the same booking code
  as `POST /bookings/` (capacity under `lock_shifts`, overlaps, the team gate,
  reminders), except for the "voucher shifts can only be booked before they
  start" rule: a help shift starts the moment it is asked for. The caller hears
  `help.accepted` for each yes. Once the shift is full the call is `filled`,
  and a late yes gets `409 help.filled`.
- **Absagen** only records the answer.
- The caller, the task's people in charge and the event admins can **end** a
  call. Its shift is deleted if nobody has booked it, otherwise shrunk to the
  people who have.
- A call is over when its shift ends; there is no sweep, `status` is derived on
  read.
- One open call per task at a time (`409 help.already_open`), which is the
  cooldown.

Who may send one is an event setting, `events.help_requests`:

| Value | Who |
|---|---|
| `off` | nobody |
| `admins` | the event admins |
| `in_charge` (default) | the event admins and the task's people in charge |
| `on_shift` | also whoever has a running shift at the task (`on_shift_task_ids`) |

The new gate is `require_help_requester` in `permissions.py`. Since the call adds
a shift, it is also a way to add a shift that earns vouchers. The event
setting is the lever for that: `admins` closes it.

### 2. "Frei zur Zuordnung" and requests for a shift

`user_availabilities.open_for_assignment` ("Ihr dürft mich einteilen", off by
default) is a switch on the availability page.

- **Einteilen** (`POST /shifts/{id}/assign`): an event admin or a person in
  charge of the task puts a member on a shift directly, if that member is
  `open_for_assignment`. Same booking checks, run for the assignee. The member
  hears `shift.assigned` ("you were put on …; if that does not work,
  cancel it under My shifts") and can cancel the booking like any other.
- **Anfragen** (`POST /shifts/{id}/requests`): for anyone else, the organiser
  sends a request with an optional note. The member hears
  `shift.assignment_requested`, and accepts (which books, with all checks) or
  declines from the dashboard or the notice. The organiser hears
  `shift.request_answered`. A pending request can be withdrawn. One pending
  request per person and shift.

Requests live in `shift_requests` (shift, user, requested by, note, status
`pending`/`accepted`/`declined`/`withdrawn`, answered at).

### 3. Suggestions for open shifts

`GET /shifts/{id}/candidates` (people in charge and event admins) lists the
event's members with the fields of "who is free" for that shift, and whether
they are already booked or asked. The shift dialog shows the free ones first,
"open for assignment" before the rest, fewest booked minutes first, each with
**Einteilen** or **Anfragen**. People in charge see only the verdict
(`full`/`partial`/…), not the member's whole calendar.

The `shift.starting_soon_unfilled` alert says how many people are free ("3
people would be free"), and opens that dialog.

### 4. The member picker knows about availability

The same candidate list feeds `EventMemberPicker` ("someone else…" in the shift
dialog), whose `unavailable` reasons say "already on this shift" and "on duty
at …", and whose hint line says "available" / "not available then" / "no
availability entered".

### 5. Shifts that fit me

`ShiftRead` and the dashboard's open shifts carry `my_availability`: how the
caller's own availability for that event covers the shift (`full`, `partial`,
`none`), or nothing when they entered none (`availability.mark_my_coverage`).
The open shift card says "Fits your availability"; the shift dialog notes a
shift outside it, softly, and booking still works. The order of the open shifts
stays soonest first: the urgent ones must not sink behind the convenient ones.

`task.published` leaves out members whose availability covers none of the
task's shifts (`availability.without_time_for_task`). Whoever entered none
still hears about it, and so does everyone when the task has no shifts yet.

### 6. Demand next to supply

`GET /events/{id}/staffing-needs` (event admins) lists every hour of the event
with open places on published tasks' timed shifts, next to how many members
would have time then: availability (or a live "on site") covering the whole
hour, and no confirmed shift overlapping it (`availability.staffing_needs`).
The team heatmap on the availability page draws it as a row "Still needed"
above the people: per day the tightest hour, red where people are missing,
the numbers in the tooltip (`needsByColumn` in `src/lib/staffing.ts`, which
puts hours after midnight in the evening's column like the rest of the grid).

### 7. Replacement when someone cancels late

Cancelling a confirmed booking (`DELETE /bookings/{id}` or a PATCH to
`cancelled`) less than 24 hours before the shift starts, or while it runs,
sends `shift.cancelled_late` to the task's people in charge who are still
members, else to the event admins, never to whoever cancelled. The notice says
how many members would have time and opens the task with that shift's dialog
(`focus_shift` in the data, `?shift=<id>` on the task page), where "Who has
time?" is. The unfilled-shift alert opens it the same way. Nobody is asked
automatically: that stays the organiser's click.

### 8. Live status "on site and free"

`event_memberships.on_site_until` (naive UTC), set with
`PUT /events/{id}/on-site/me {minutes}` (15 minutes to 12 hours) and cleared
with `DELETE`; it runs out by itself. While it lasts, `event_candidates` adds
"now until then" to the member's availability (`live_stretch`), so they count
as free even without planned availability, and sorts them before everyone
else who is free. Help calls therefore go to the live-free first. The
dashboard shows the switch only on the event's days; the shift dialog marks
such a member "On site".

## The grid across midnight (#85)

The event's default window may now be `18:00–02:00`. The availability page
then shows, per event day, the hours 18…23, 0, 1 in that order; the cells after
midnight are the next morning of the same column. `src/lib/availability-grid.ts`
does the arithmetic (window hours, cell ↔ absolute hour, entries ↔ cells,
totals) so the paint grid, the daily window, the heatmap and the totals agree,
and stays covered by its own spec. The daily window slider runs from the
window's start over 24 hours, so `22:00–02:00` is one drag. A task's "outside
the event's window" hint understands the wrap.

## Data

| Table | Change |
|---|---|
| `events` | `help_requests` `VARCHAR(16)` NOT NULL default `in_charge`, CHECK |
| `user_availabilities` | `open_for_assignment` `BOOLEAN` NOT NULL default false |
| `event_memberships` | `on_site_until` `TIMESTAMP` (naive UTC) NULL, migration `20261130_0001` |
| `shift_requests` | new; FKs to `shifts`, `users` CASCADE, `requested_by_id` CASCADE; partial unique `(shift_id, user_id) WHERE status = 'pending'` |
| `help_requests` | new; `event_id`, `task_id`, `shift_id` CASCADE, `requested_by_id` CASCADE, `needed`, `message`, `include_unregistered`, `status` (`open`/`cancelled`), `closed_at` |
| `help_request_recipients` | new; `help_request_id`, `user_id` CASCADE, `response` (`accepted`/`declined`/NULL), `responded_at`; unique `(help_request_id, user_id)` |

All new foreign keys cascade from the shift, task or user, so the sandbox
sweep (which deletes shifts, tasks and users in its load-bearing order) removes
the new rows without new steps. The data export (`GET /users/me/export`) adds
the requests a user received and their answers to help calls.

## Notifications

| Code | To | Default channels |
|---|---|---|
| `help.requested` | the free members asked | push, Telegram |
| `help.accepted` | the caller | push |
| `shift.assignment_requested` | the member asked | e-mail, push |
| `shift.assigned` | the member put on a shift | e-mail, push |
| `shift.request_answered` | whoever sent the request | push |
| `shift.cancelled_late` | the task's people in charge, else the event admins | push |

## Order of work

1. #85 in the backend; the `availability` logic; `open_for_assignment`.
2. Candidates, requests and assignment (use cases 2–4), with the shift dialog.
3. Help calls (use case 1), with the event setting and the task button.
4. The grid across midnight, the dashboard cards, the alert's count.
5. Use cases 7, 5, 8 and 6, each on its own.
