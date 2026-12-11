"""Database-backed university ACL for VinhGPT."""

from typing import Optional

from sqlalchemy import Connection, text

from docsgpt.security.vinhgpt_acl import authorize_document
from docsgpt.workspaces.principal import is_principal_id

VALID_UNIVERSITY_ROLES = frozenset({"student", "staff", "admin"})


class VinhGPTACLRepository:

    def __init__(self, conn: Connection) -> None:
        self._conn = conn

    def get_role(self, user_id: str) -> Optional[str]:
        if not user_id:
            return None

        return self._conn.execute(
            text("""
                SELECT r.role
                FROM vinhgpt_user_roles r
                JOIN users u ON u.user_id = r.user_id
                WHERE r.user_id = :user_id
                  AND u.active = true
                  AND u.kind = 'user'
            """),
            {"user_id": user_id},
        ).scalar_one_or_none()

    def get_role_record(self, user_id: str) -> Optional[dict]:
        """Return the current university role and its assignment origin."""
        if not user_id:
            return None
        row = self._conn.execute(
            text("""
                SELECT role, grant_source
                FROM vinhgpt_user_roles
                WHERE user_id = :user_id
            """),
            {"user_id": user_id},
        ).mappings().first()
        return dict(row) if row is not None else None

    def ensure_oidc_default_role(self, user_id: str, role: str = "student") -> bool:
        """Give a new OIDC user the least-privileged default role.

        Existing manual or OIDC-derived assignments are never overwritten.
        """
        if (
            not isinstance(user_id, str)
            or not user_id
            or is_principal_id(user_id)
            or role not in VALID_UNIVERSITY_ROLES
        ):
            return False
        result = self._conn.execute(
            text("""
                INSERT INTO vinhgpt_user_roles (user_id, role, grant_source)
                VALUES (:user_id, :role, 'oidc_default')
                ON CONFLICT (user_id) DO NOTHING
            """),
            {"user_id": user_id, "role": role},
        )
        return bool(result.rowcount)

    def reconcile_oidc_role(
        self, user_id: str, role: str, grant_source: str = "oidc_group"
    ) -> Optional[str]:
        """Reconcile a group-derived role without overwriting manual assignments.

        Returns ``granted`` or ``changed`` when the effective OIDC assignment
        changed, otherwise None. A concurrent/manual grant always wins.
        """
        if (
            not isinstance(user_id, str)
            or not user_id
            or is_principal_id(user_id)
            or role not in VALID_UNIVERSITY_ROLES
        ):
            raise ValueError("invalid VinhUniGPT role")
        if grant_source not in {"oidc_group", "oidc_default"}:
            raise ValueError("invalid VinhUniGPT role source")

        current = self.get_role_record(user_id)
        if current and current["grant_source"] == "manual":
            return None
        if current and current["role"] == role and current["grant_source"] == grant_source:
            return None

        if current:
            result = self._conn.execute(
                text("""
                    UPDATE vinhgpt_user_roles
                    SET role = :role,
                        grant_source = :grant_source,
                        updated_at = now()
                    WHERE user_id = :user_id
                      AND grant_source <> 'manual'
                """),
                {
                    "user_id": user_id,
                    "role": role,
                    "grant_source": grant_source,
                },
            )
            return "changed" if result.rowcount else None

        result = self._conn.execute(
            text("""
                INSERT INTO vinhgpt_user_roles (user_id, role, grant_source)
                VALUES (:user_id, :role, :grant_source)
                ON CONFLICT (user_id) DO NOTHING
            """),
            {
                "user_id": user_id,
                "role": role,
                "grant_source": grant_source,
            },
        )
        return "granted" if result.rowcount else None

    def set_manual_role(self, user_id: str, role: str) -> Optional[str]:
        """Set an operator-approved role; manual assignments override OIDC."""
        if (
            not isinstance(user_id, str)
            or not user_id
            or is_principal_id(user_id)
            or role not in VALID_UNIVERSITY_ROLES
        ):
            raise ValueError("invalid VinhUniGPT role")
        current = self.get_role_record(user_id)
        if current and current["role"] == role and current["grant_source"] == "manual":
            return None
        self._conn.execute(
            text("""
                INSERT INTO vinhgpt_user_roles (user_id, role, grant_source)
                VALUES (:user_id, :role, 'manual')
                ON CONFLICT (user_id) DO UPDATE
                SET role = EXCLUDED.role,
                    grant_source = 'manual',
                    updated_at = now()
            """),
            {"user_id": user_id, "role": role},
        )
        return "granted" if current is None else "changed"

    def count_users_with_role(self, role: str) -> int:
        if role not in VALID_UNIVERSITY_ROLES:
            return 0
        return int(self._conn.execute(
            text("""
                SELECT count(*)
                FROM vinhgpt_user_roles r
                JOIN users u ON u.user_id = r.user_id
                WHERE r.role = :role
                  AND u.active = true
                  AND u.kind = 'user'
            """),
            {"role": role},
        ).scalar_one())

    def list_roles(
        self, *, query: str = "", role: str | None = None, active: bool | None = None,
        local_only: bool = False, gemini_pending: bool = False,
    ) -> list[dict]:
        """List university accounts matching a name, role or activation filter."""
        where = ["u.kind = 'user'"]
        params: dict = {}
        if local_only:
            where.append("a.user_id IS NOT NULL")
        if gemini_pending:
            where.append("u.active AND u.tool_preferences ->> 'vinhgpt_gemini_access' = 'pending'")
        if query:
            where.append("strpos(lower(concat_ws(' ', a.username, u.email, r.user_id)), :query) > 0")
            params["query"] = query.lower()
        if role is not None:
            where.append("r.role = :role")
            params["role"] = role
        if active is not None:
            where.append("u.active = :active")
            params["active"] = active
        rows = self._conn.execute(
            text(f"""
                SELECT r.user_id, a.username, u.email, u.active, r.role,
                       r.grant_source, r.updated_at,
                       COALESCE(u.tool_preferences ->> 'vinhgpt_gemini_access', 'none') AS gemini_access
                FROM vinhgpt_user_roles r
                JOIN users u ON u.user_id = r.user_id
                LEFT JOIN vinhgpt_local_accounts a ON a.user_id = r.user_id
                WHERE {" AND ".join(where)}
                ORDER BY r.role, a.username, u.email, r.user_id
            """),
            params,
        ).mappings().all()
        return [dict(row) for row in rows]

    def get_access_level(
        self, source_id: str
    ) -> Optional[str]:
        if not source_id:
            return None

        return self._conn.execute(
            text("""
                SELECT access_level
                FROM vinhgpt_source_acl
                WHERE source_id = CAST(:source_id AS UUID)
            """),
            {"source_id": source_id},
        ).scalar_one_or_none()

    def access_levels(self, source_ids: list[str]) -> dict[str, str]:
        """Return explicit classifications for the given canonical sources."""
        if not source_ids:
            return {}
        rows = self._conn.execute(
            text("SELECT source_id::text, access_level FROM vinhgpt_source_acl WHERE source_id = ANY(CAST(:ids AS uuid[]))"),
            {"ids": source_ids},
        )
        return dict(rows.all())

    def can_read(
        self,
        user_id: str,
        source_id: str,
        *,
        resource_allowed: bool,
    ) -> bool:
        if not user_id or resource_allowed is not True:
            return False

        role = self.get_role(user_id)

        if role is None:
            return False

        level = self.get_access_level(source_id)

        return authorize_document(
            role,
            level,
            authenticated=True,
            active_user=True,
            resource_allowed=resource_allowed,
        )
