"""Map verified OIDC group claims to VinhUniGPT's university roles.

This mapping is intentionally independent from DocsGPT's global ``admin``
role mapping. A VinhUniGPT admin is not automatically a DocsGPT platform
administrator.
"""

from __future__ import annotations


def _groups(value: str | None) -> frozenset[str]:
    return frozenset(item.strip() for item in (value or "").split(",") if item.strip())


def resolve_vinhgpt_oidc_role(
    groups: list[str] | tuple[str, ...] | None,
    *,
    student_groups: str | None = None,
    staff_groups: str | None = None,
    admin_groups: str | None = None,
) -> tuple[str, str] | None:
    """Return ``(role, grant_source)`` for an asserted group claim.

    ``None`` means the IdP did not assert the configured groups claim at all;
    callers must preserve an existing OIDC grant in that case. An asserted but
    empty/unmapped group list resolves to the least-privileged ``student``
    default. When groups overlap, admin > staff > student is the precedence.
    """
    if groups is None:
        return None

    asserted = {str(group) for group in groups}
    if asserted & _groups(admin_groups):
        return "admin", "oidc_group"
    if asserted & _groups(staff_groups):
        return "staff", "oidc_group"
    if asserted & _groups(student_groups):
        return "student", "oidc_group"
    return "student", "oidc_default"
