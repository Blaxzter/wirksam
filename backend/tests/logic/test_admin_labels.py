"""How people are named on the superadmin's screens (``logic/admin/labels.py``)."""

import uuid

import pytest

from app.logic.admin.labels import initials, is_organisation_name, person_label
from app.models.user import User

ID = uuid.UUID("abcd1234-0000-0000-0000-000000000000")


def _user(name: str | None) -> User:
    return User(id=ID, subject="local|x", name=name, roles=[])


class TestPersonLabel:
    def test_first_name_becomes_an_initial(self) -> None:
        assert person_label("Maria Weber", ID) == "M. Weber"

    def test_middle_names_are_dropped(self) -> None:
        assert person_label("anna maria   von weber", ID) == "A. weber"

    @pytest.mark.parametrize(
        "name",
        [
            "Laufverein Ost e. V.",
            "Laufverein Ost e.V.",
            "Diakonie Hilfe gGmbH",
            "Stiftung Kirchenmusik",
            "Posaunenchor Verein",
        ],
    )
    def test_organisation_stays_whole(self, name: str) -> None:
        assert is_organisation_name(name)
        assert person_label(name, ID) == name

    def test_organisation_is_cut_to_sixty(self) -> None:
        name = "Förderverein " + "x" * 80 + " e. V."
        assert person_label(name, ID) == name[:60]

    def test_legal_form_must_be_a_whole_word(self) -> None:
        # "Vereinsheim" and "Agathe" contain "Verein" and "AG" but name a person.
        assert not is_organisation_name("Agathe Vereinsheim")
        assert person_label("Agathe Vereinsheim", ID) == "A. Vereinsheim"

    def test_single_word_stays(self) -> None:
        assert person_label("Maria", ID) == "Maria"
        assert person_label("x" * 40, ID) == "x" * 30

    @pytest.mark.parametrize("name", [None, "", "   "])
    def test_blank_falls_back_to_the_id(self, name: str | None) -> None:
        assert person_label(name, ID) == "#abcd"


class TestInitials:
    def test_first_and_last_word(self) -> None:
        assert initials(_user("Frederic Abraham")) == "F. A."
        assert initials(_user("frederic von abraham")) == "F. A."

    def test_single_word(self) -> None:
        assert initials(_user("Frederic")) == "F."

    @pytest.mark.parametrize("name", [None, " "])
    def test_blank_falls_back_to_the_id(self, name: str | None) -> None:
        assert initials(_user(name)) == "#abcd"
