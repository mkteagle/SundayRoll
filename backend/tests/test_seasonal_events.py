from datetime import date

import pytest

from seasonal_events import easter_sunday


@pytest.mark.parametrize(("year", "month", "day"), [
    (1900, 4, 15),
    (2010, 4, 4),
    (2024, 3, 31),
    (2025, 4, 20),
    (2026, 4, 5),
    (2038, 4, 25),
])
def test_easter_uses_the_gregorian_calendar(year, month, day):
    assert easter_sunday(year) == date(year, month, day)
