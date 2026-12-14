"""How a person is named on the superadmin's screens and in the audit log.

Full names never leave the backend from ``/admin``: a person appears as
"M. Weber", an organisation by its whole name, and the superadmin who acted as
initials ("F. A."). The one exception is the email in the owner-candidate
search, where the superadmin has to tell two people of the same name apart.
"""

import re
import uuid

from app.models.user import User

#: A legal-form or organisation word, matched case-insensitively as a whole
#: word. A name that contains one belongs to an organisation and is shown whole.
_ORGANISATION = re.compile(
    r"(?<!\w)(?:e\.\s?V\.|gGmbH|GmbH|gUG|UG|AG|eG|KG|Stiftung|Verein|Verband)(?!\w)",
    re.IGNORECASE,
)

_ORGANISATION_MAX = 60
_SINGLE_WORD_MAX = 30


def _fallback(user_id: uuid.UUID) -> str:
    return "#" + user_id.hex[:4]


def is_organisation_name(name: str) -> bool:
    """Whether ``name`` names an organisation ("Laufverein Ost e. V.")."""
    return _ORGANISATION.search(name) is not None


def person_label(name: str | None, user_id: uuid.UUID) -> str:
    """A person's name shortened: "Maria Weber" becomes "M. Weber".

    An organisation's name (see ``is_organisation_name``) and a single word are
    returned as they are, cut to a sensible length.

    A blank name gives ``#`` and the first four hex digits of the id, so two
    nameless accounts can still be told apart.
    """
    words = (name or "").split()
    if not words:
        return _fallback(user_id)
    whole = " ".join(words)
    if is_organisation_name(whole):
        return whole[:_ORGANISATION_MAX]
    if len(words) == 1:
        return words[0][:_SINGLE_WORD_MAX]
    return f"{words[0][0].upper()}. {words[-1][:_SINGLE_WORD_MAX]}"


def initials(user: User) -> str:
    """The initials of the first and last word: "Frederic Abraham" is "F. A."."""
    words = (user.name or "").split()
    if not words:
        return _fallback(user.id)
    if len(words) == 1:
        return f"{words[0][0].upper()}."
    return f"{words[0][0].upper()}. {words[-1][0].upper()}."
