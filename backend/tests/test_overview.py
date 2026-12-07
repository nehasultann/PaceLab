"""Offline tests for the season overview helpers."""

import pytest

from ghostcar import overview


@pytest.mark.parametrize(
    "name,title,same",
    [
        ("Max Verstappen", "Max Verstappen", True),
        ("Max Verstappen", "Jos Verstappen", False),  # his father
        ("Carlos Sainz", "Carlos Sainz Sr.", False),  # his father
        ("Carlos Sainz", "Carlos Sainz Jr.", True),
        ("Alexander Albon", "Alex Albon", True),  # short first name
        ("George Russell", "George Russell (racing driver)", True),
        ("Nico Hulkenberg", "Nico Hülkenberg", True),  # accents
        ("Lando Norris", "Norris (surname)", False),
    ],
)
def test_photo_article_must_be_the_same_driver(name, title, same):
    assert overview._same_person(name, title) is same


def test_positions_ignore_non_numeric_codes():
    assert overview._pos(3) == 3 and overview._pos("12") == 12
    assert overview._pos("RT") is None and overview._pos(None) is None


def test_display_names():
    assert overview._display_name("Max VERSTAPPEN") == "Max Verstappen"
    assert overview._display_name("Andrea Kimi ANTONELLI") == "Andrea Kimi Antonelli"
