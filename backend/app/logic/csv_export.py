"""Writing CSV files that people open in a spreadsheet."""

import csv
import io
import re
from collections.abc import Iterable, Sequence

# A spreadsheet reads a cell as a formula when it begins with one of these. The
# full-width forms count too: Excel treats them as their ASCII twins.
#
# The start of a value is not the only start of a cell. Excel with a German
# locale splits a comma-separated file at semicolons instead, and then the
# quotes around a value no longer hold it together, so whatever follows a
# semicolon, a tab or a line break can open a cell of its own.
_FORMULA_START = re.compile(r'(^|[;\t\r\n])(?=[ "]*[=+\-@\uff1d\uff0b\uff0d\uff20])')


def plain_text(value: str) -> str:
    """The value with an apostrophe before anything a spreadsheet would run.

    A signed number gets one too: split at semicolons, the whole line is one
    cell, and a name like "+1" would open it. Hours carry no sign, so their
    columns can still be summed.
    """
    return _FORMULA_START.sub(r"\1'", value)


def to_csv(header: Sequence[str], rows: Iterable[Sequence[str | int]]) -> str:
    """A CSV file as text, with every text cell passed through `plain_text`."""
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(header)
    for row in rows:
        writer.writerow(
            [plain_text(cell) if isinstance(cell, str) else cell for cell in row]
        )
    return output.getvalue()
