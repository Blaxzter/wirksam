"""Who is free when: availability as intervals, and how they cover a stretch.

Pure functions of ``app.logic.availability``; the member list built on them is
covered by the routes (``test_shift_requests.py``, ``test_help_requests.py``).
"""

import datetime as dt
import uuid

from app.logic.availability import (
    availability_intervals,
    coverage_of,
    shift_stretch,
    stretch,
)
from app.models.shift import Shift
from app.models.user_availability import UserAvailability, UserAvailabilityDate

D = dt.date(2026, 6, 12)


def at(day: dt.date, h: int, m: int = 0) -> dt.datetime:
    return dt.datetime.combine(day, dt.time(h, m))


def availability(
    kind: str,
    *,
    default_start_time: dt.time | None = None,
    default_end_time: dt.time | None = None,
) -> UserAvailability:
    return UserAvailability(
        user_id=uuid.uuid4(),
        event_id=uuid.uuid4(),
        availability_type=kind,
        default_start_time=default_start_time,
        default_end_time=default_end_time,
    )


def row(day: dt.date, start: dt.time | None = None, end: dt.time | None = None):
    return UserAvailabilityDate(
        availability_id=uuid.uuid4(), slot_date=day, start_time=start, end_time=end
    )


class TestStretch:
    def test_whole_day_without_times(self) -> None:
        assert stretch(D, None, None) == (at(D, 0), at(D + dt.timedelta(days=1), 0))

    def test_end_of_day_marker_is_midnight(self) -> None:
        """The grid sends 23:59:59 for "until midnight"."""
        assert stretch(D, dt.time(18), dt.time(23, 59, 59))[1] == at(
            D + dt.timedelta(days=1), 0
        )

    def test_end_before_start_runs_into_the_next_morning(self) -> None:
        """#85: an evening column, 18:00-02:00, is one night."""
        assert stretch(D, dt.time(18), dt.time(2)) == (
            at(D, 18),
            at(D + dt.timedelta(days=1), 2),
        )

    def test_shift_without_times_is_its_whole_day(self) -> None:
        shift = Shift(task_id=uuid.uuid4(), title="x", date=D)
        assert shift_stretch(shift) == (at(D, 0), at(D + dt.timedelta(days=1), 0))


class TestIntervals:
    target = (at(D, 10), at(D, 12))

    def test_fully_available_is_always(self) -> None:
        assert (
            availability_intervals(
                availability("fully_available"), [], around=self.target
            )
            is None
        )

    def test_daily_window_without_times_is_always(self) -> None:
        avail = availability("time_range")
        assert availability_intervals(avail, [], around=self.target) is None

    def test_daily_window_repeats_from_the_day_before(self) -> None:
        avail = availability(
            "time_range", default_start_time=dt.time(9), default_end_time=dt.time(17)
        )
        out = availability_intervals(avail, [], around=self.target)
        assert out is not None
        assert (at(D, 9), at(D, 17)) in out
        assert out[0][0].date() == D - dt.timedelta(days=1)

    def test_overnight_daily_window_reaches_into_the_morning(self) -> None:
        """22:00-02:00 every day covers 01:00, from the evening before."""
        avail = availability(
            "time_range", default_start_time=dt.time(22), default_end_time=dt.time(2)
        )
        early = (at(D, 0, 30), at(D, 1, 30))
        out = availability_intervals(avail, [], around=early)
        assert coverage_of(out, early) == "full"

    def test_specific_dates_one_interval_per_row(self) -> None:
        avail = availability("specific_dates")
        rows = [row(D, dt.time(8), dt.time(11)), row(D + dt.timedelta(days=1))]
        out = availability_intervals(avail, rows, around=self.target)
        assert out == [
            (at(D, 8), at(D, 11)),
            (at(D + dt.timedelta(days=1), 0), at(D + dt.timedelta(days=2), 0)),
        ]


class TestCoverage:
    target = (at(D, 10), at(D, 12))

    def test_always(self) -> None:
        assert coverage_of(None, self.target) == "full"

    def test_full_from_two_adjoining_stretches(self) -> None:
        assert (
            coverage_of([(at(D, 11), at(D, 13)), (at(D, 9), at(D, 11))], self.target)
            == "full"
        )

    def test_overlapping_stretches_are_not_counted_twice(self) -> None:
        """9-11:30 and 10-11:30 leave 11:30-12 open."""
        stretches = [(at(D, 9), at(D, 11, 30)), (at(D, 10), at(D, 11, 30))]
        assert coverage_of(stretches, self.target) == "partial"

    def test_partial(self) -> None:
        assert coverage_of([(at(D, 11), at(D, 15))], self.target) == "partial"

    def test_none(self) -> None:
        assert coverage_of([(at(D, 13), at(D, 15))], self.target) == "none"
        assert coverage_of([], self.target) == "none"
