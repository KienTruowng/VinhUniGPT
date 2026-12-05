"""Pre-retrieval source guard for VinhGPT."""

import logging
from typing import Any
from uuid import UUID

from sqlalchemy import Connection

from docsgpt.security.vinhgpt_authorization import (
    filter_authorized_sources,
    university_mode,
)
from docsgpt.storage.db.repositories.vinhgpt_acl import VinhGPTACLRepository

logger = logging.getLogger(__name__)


def canonical_id(value: object) -> str | None:
    """Return the UUID spelling used by source rows and classifications."""
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError):
        return None


def restrict_sources(
    conn: Connection,
    reader_id: str | None,
    source: dict[str, Any] | None,
    entries: list[dict[str, Any]],
    *,
    legacy_agent_scope: bool = False,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Restrict both retrieval inputs to authorized sources.

    Legacy agents may use unclassified sources already authorized by the
    platform's agent scope. Classified sources always need a personal grant.
    """
    source = dict(source or {})
    raw_ids = source.get("active_docs") or []

    if isinstance(raw_ids, str):
        raw_ids = [raw_ids]

    if not isinstance(raw_ids, (list, tuple)):
        raw_ids = []

    if legacy_agent_scope and not university_mode():
        canonical = list(dict.fromkeys(sid for value in raw_ids if (sid := canonical_id(value))))
        explicit_levels = VinhGPTACLRepository(conn).access_levels(canonical)
        allowed = set(filter_authorized_sources(conn, reader_id, [sid for sid in canonical if sid in explicit_levels]))
        allowed_ids = [sid for sid in canonical if sid not in explicit_levels or sid in allowed]
    else:
        allowed_ids = filter_authorized_sources(conn, reader_id, raw_ids)

    allowed = set(allowed_ids)
    filtered_entries = []
    seen = set()

    for entry in entries or []:
        if not isinstance(entry, dict):
            continue

        sid = canonical_id(entry.get("id"))

        if sid not in allowed or sid in seen:
            continue

        filtered_entries.append({
            **entry,
            "id": sid,
        })

        seen.add(sid)

    source["active_docs"] = allowed_ids

    return source, filtered_entries


def resolve_reader(authenticated_user: str | None = None, *, external: bool = False) -> str | None:
    """Resolve the actual reader, never the agent owner."""
    if external:
        return None

    from docsgpt.api.user.resource_access import (
        current_run_reader,
    )

    reader = current_run_reader()

    if reader is not None:
        return reader or None

    return authenticated_user or None


def guard_retrieval(
    reader_id: str | None,
    source: dict[str, Any] | None,
    entries: list[dict[str, Any]],
    *,
    legacy_agent_scope: bool = False,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Open a short-lived database connection and fail closed."""
    from docsgpt.storage.db.session import db_readonly

    if not (source or {}).get("active_docs"):
        return {**(source or {}), "active_docs": []}, []

    try:
        with db_readonly() as conn:
            return restrict_sources(
                conn, reader_id, source, entries, legacy_agent_scope=legacy_agent_scope
            )
    except Exception as exc:
        logger.warning(
            "VinhGPT retrieval ACL failed closed: %s",
            type(exc).__name__,
        )

        blocked = dict(source or {})
        blocked["active_docs"] = []

        return blocked, []
