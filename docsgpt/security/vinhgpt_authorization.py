"""Pre-retrieval authorization service for VinhGPT."""

import logging
from functools import wraps
from uuid import UUID

from flask import jsonify, make_response, request
from sqlalchemy import Connection, select

from docsgpt.core.settings import settings
from docsgpt.security.vinhgpt_acl import can_read_document
from docsgpt.storage.db.models import vinhgpt_source_acl_table
from docsgpt.storage.db.repositories.vinhgpt_acl import (
    VinhGPTACLRepository,
)
from docsgpt.storage.db.repositories.vinhgpt_library import under_review
from docsgpt.storage.db.session import db_readonly

logger = logging.getLogger(__name__)


def university_mode() -> bool:
    """Whether the authentication mode identifies individual university users."""
    return settings.AUTH_TYPE in {"oidc", "local"}


def library_can_read(conn: Connection, user_id: str, source_id: str) -> bool:
    """Allow readers with a live university role to use an explicitly published source."""
    if not university_mode():
        return False
    acl = vinhgpt_source_acl_table
    scope = conn.execute(select(acl.c.access_level).where(acl.c.source_id == UUID(source_id), acl.c.in_library))
    level = scope.scalar_one_or_none()
    return bool(level and can_read_document(VinhGPTACLRepository(conn).get_role(user_id), level))


def _classification_allows(role: str | None, level: str | None, owner: bool) -> bool:
    if level is not None:
        return can_read_document(role, level)
    # Legacy single-user installs keep upstream permissions for unclassified
    # sources. In university mode an unclassified source stays in its owner's
    # staff/admin workspace until an administrator assigns its audience.
    return not university_mode() or (owner and role in {"staff", "admin"})


def source_policy(
    conn: Connection, user_id: str, source_id: str, owner_id: str, action: str = "use",
) -> tuple[bool, bool]:
    """Return whether a source is visible and the action is allowed after upstream access."""
    repo = VinhGPTACLRepository(conn)
    role = repo.get_role(user_id)
    visible = _classification_allows(role, repo.get_access_level(source_id), owner_id == user_id)
    can_act = action in {"use", "move_folder"} or not university_mode() or role == "admin"
    if not can_act and role == "staff" and owner_id == user_id:
        can_act = not under_review(conn, UUID(source_id))
    return visible, can_act


def filter_source_rows(conn: Connection, user_id: str, rows: list[dict]) -> list[dict]:
    """Filter upstream-visible source rows before exposing names, facets or counts."""
    if not rows:
        return []
    repo = VinhGPTACLRepository(conn)
    levels = repo.access_levels([str(row["id"]) for row in rows])
    role = repo.get_role(user_id)
    return [
        row for row in rows
        if _classification_allows(role, levels.get(str(row["id"])), row.get("user_id") == user_id)
    ]


def authorize_source(conn, user_id, source_id):
    """Require both upstream resource access and university ACL.

    The caller must supply an authenticated user identity.
    Missing identity, invalid source and database failures deny access.
    """
    if not isinstance(user_id, str) or not user_id.strip():
        return False

    try:
        sid = str(UUID(str(source_id)))

        from docsgpt.api.user.team_sharing import can_access

        original_allowed = can_access(
            conn, "source", sid, user_id
        )

        if not original_allowed:
            return False

        from docsgpt.api.user.resource_access import resource_owner

        owner = resource_owner(conn, "source", sid)
        if not owner:
            return False
        visible, _ = source_policy(conn, user_id, sid, owner)
        return visible

    except Exception as exc:
        logger.warning(
            "VinhGPT ACL denied source: %s",
            type(exc).__name__,
        )
        return False


def filter_authorized_sources(conn, user_id, source_ids):
    """Return only authorized canonical source IDs in original order."""
    if isinstance(source_ids, str):
        source_ids = [source_ids]

    allowed = []
    seen = set()

    for source_id in source_ids or []:
        try:
            sid = str(UUID(str(source_id)))
        except (ValueError, TypeError):
            continue

        if sid in seen:
            continue

        seen.add(sid)

        if authorize_source(conn, user_id, sid):
            allowed.append(sid)

    return allowed


def vinhgpt_admin_required(func):
    """Authorize university administration from the database, never JWT claims.

    DocsGPT's platform ``admin`` role is deliberately not sufficient. Database
    failures return 503 and never grant university administration.
    """
    @wraps(func)
    def wrapper(*args, **kwargs):
        token = getattr(request, "decoded_token", None)
        user_id = token.get("sub") if isinstance(token, dict) else None
        if not user_id:
            return make_response(
                jsonify({"success": False, "message": "Vui lòng đăng nhập."}),
                401,
            )
        university_session = (
            (settings.AUTH_TYPE == "oidc" and token.get("oidc_sub"))
            or (settings.AUTH_TYPE == "local" and token.get("local_session_id"))
        )
        if not university_session:
            return make_response(
                jsonify({"success": False, "message": "Cần đăng nhập bằng tài khoản VinhUniGPT."}),
                403,
            )
        try:
            with db_readonly() as conn:
                role = VinhGPTACLRepository(conn).get_role(user_id)
        except Exception:
            logger.exception("VinhUniGPT admin role lookup failed")
            return make_response(
                jsonify({"success": False, "message": "Tạm thời không xác minh được quyền truy cập."}),
                503,
            )
        if role != "admin":
            return make_response(
                jsonify({"success": False, "message": "Cần quyền quản trị VinhUniGPT."}),
                403,
            )
        return func(*args, **kwargs)

    return wrapper
