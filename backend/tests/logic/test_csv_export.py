"""Tests for the CSV files people open in a spreadsheet."""

import csv
import io

import pytest

from app.logic.csv_export import plain_text, to_csv


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("=1+1", "'=1+1"),
        ("+1+1", "'+1+1"),
        ("-1+1", "'-1+1"),
        ("@SUM(A1)", "'@SUM(A1)"),
        ("\uff1d1+1", "'\uff1d1+1"),
        ("  =1+1", "'  =1+1"),
        ('"=1+1', "'\"=1+1"),
        ("\t=1+1", "\t'=1+1"),
        # A German Excel starts a new cell after each of these.
        ("Kim;=1+1", "Kim;'=1+1"),
        ('Kim;"=1+1"', 'Kim;\'"=1+1"'),
        ("Kim\n=1+1", "Kim\n'=1+1"),
        ("Kim\r\n=1+1", "Kim\r\n'=1+1"),
        ("=1;=2", "'=1;'=2"),
        # A name can be a signed number, and it is the first cell of its line.
        ("+1", "'+1"),
        ("-1.50", "'-1.50"),
    ],
)
def test_a_formula_becomes_text(value: str, expected: str):
    assert plain_text(value) == expected


@pytest.mark.parametrize(
    "value",
    [
        "",
        "Kim Weber",
        "Anne-Marie O'Neil",
        "kim+shift@example.com",
        "Auf- und Abbau; Theke",
        "2026-06-12",
        "a = b",
        "2.50",
    ],
)
def test_ordinary_values_stay_as_they_are(value: str):
    assert plain_text(value) == value


def test_to_csv_covers_every_text_cell_and_keeps_numbers():
    text = to_csv(["Name", "Shifts", "Note"], [["=1+1", 3, "a, b"], ["Kim", -1, "@x"]])

    assert list(csv.reader(io.StringIO(text))) == [
        ["Name", "Shifts", "Note"],
        ["'=1+1", "3", "a, b"],
        ["Kim", "-1", "'@x"],
    ]
