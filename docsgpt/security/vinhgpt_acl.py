"""University document access policy developed for VinhGPT."""

from enum import Enum
from typing import Optional


class UniversityRole(str, Enum):
    STUDENT = "student"
    STAFF = "staff"
    ADMIN = "admin"


class AccessLevel(str, Enum):
    PUBLIC = "public"
    STAFF_ONLY = "staff_only"
    ADMIN_ONLY = "admin_only"


_ALLOWED_LEVELS = {
    UniversityRole.STUDENT: frozenset({
        AccessLevel.PUBLIC,
    }),
    UniversityRole.STAFF: frozenset({
        AccessLevel.PUBLIC,
        AccessLevel.STAFF_ONLY,
    }),
    UniversityRole.ADMIN: frozenset({
        AccessLevel.PUBLIC,
        AccessLevel.STAFF_ONLY,
        AccessLevel.ADMIN_ONLY,
    }),
}


def document_access_levels(role: Optional[str]) -> frozenset[AccessLevel]:
    """Return the classifications available to a verified university role."""
    return _ALLOWED_LEVELS.get(role, frozenset())


def can_read_document(
    role: Optional[str],
    access_level: Optional[str],
) -> bool:
    """Return whether a verified role may read a classified document.

    Missing or invalid values are denied.
    This policy does not replace authentication or resource ownership checks.
    """
    try:
        verified_role = UniversityRole(role)
        verified_level = AccessLevel(access_level)
    except (ValueError, TypeError):
        return False

    return verified_level in _ALLOWED_LEVELS[verified_role]


def authorize_document(
    role: Optional[str],
    access_level: Optional[str],
    *,
    authenticated: bool,
    active_user: bool,
    resource_allowed: bool,
) -> bool:
    """Require authentication, existing permissions and university ACL."""
    return (
        authenticated is True
        and active_user is True
        and resource_allowed is True
        and can_read_document(role, access_level)
    )
