"""University role administration for VinhUniGPT.

University roles are separate from DocsGPT's platform RBAC. Only a principal
whose active university role is ``admin`` can manage these assignments.
"""

from __future__ import annotations

import logging
from uuid import UUID

from flask import jsonify, make_response, request
from flask_restx import Namespace, Resource
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from docsgpt.core.settings import settings
from docsgpt.security.vinhgpt_authorization import vinhgpt_admin_required
from docsgpt.security.vinhgpt_local_auth import normalize_username, valid_new_password
from docsgpt.storage.db.repositories.auth_events import AuthEventsRepository
from docsgpt.storage.db.repositories.users import UsersRepository
from docsgpt.storage.db.repositories.vinhgpt_acl import (
    VALID_UNIVERSITY_ROLES,
    VinhGPTACLRepository,
)
from docsgpt.storage.db.repositories.vinhgpt_local_auth import LocalAuthRepository
from docsgpt.storage.db.session import db_readonly, db_session
from docsgpt.workspaces.principal import is_principal_id

logger = logging.getLogger(__name__)

vinhgpt_ns = Namespace(
    "vinhgpt",
    description="VinhUniGPT university identity and role management",
    path="/api",
)

_ACCESS_LEVELS = {"public", "staff_only", "admin_only"}


@vinhgpt_ns.route("/vinhgpt/admin/overview")
class VinhGPTAdminOverviewResource(Resource):
    @vinhgpt_admin_required
    def get(self):
        """Return real counts for university roles, document status and chat questions."""
        with db_readonly() as conn:
            roles = dict(conn.execute(text("""
                SELECT r.role, count(*) FROM vinhgpt_user_roles r
                JOIN users u ON u.user_id = r.user_id
                WHERE u.kind = 'user' GROUP BY r.role
            """)).all())
            documents = dict(conn.execute(text("""
                SELECT CASE
                    WHEN p.status = 'stalled' THEN 'failed'
                    WHEN p.embedded_chunks < p.total_chunks THEN 'processing'
                    ELSE 'ready' END AS state, count(*)
                FROM sources s LEFT JOIN ingest_chunk_progress p ON p.source_id = s.id
                GROUP BY state
            """)).all())
            accounts = conn.execute(text("SELECT count(*) FROM users WHERE kind = 'user'")).scalar_one()
            questions = conn.execute(text("SELECT count(*) FROM conversation_messages WHERE prompt IS NOT NULL")).scalar_one()
        return {"accounts": accounts, "roles": roles, "documents": documents, "questions": questions}


@vinhgpt_ns.route("/vinhgpt/admin/sources")
class VinhGPTAdminSourcesResource(Resource):
    @vinhgpt_admin_required
    def get(self):
        """List source metadata for university access administration."""
        limit = min(max(request.args.get("limit", default=25, type=int), 1), 100)
        offset = max(request.args.get("offset", default=0, type=int), 0)
        with db_readonly() as conn:
            rows = conn.execute(text("""
                SELECT s.id::text AS id, s.name, a.access_level
                FROM sources s LEFT JOIN vinhgpt_source_acl a ON a.source_id = s.id
                ORDER BY s.created_at DESC, s.id LIMIT :limit OFFSET :offset
            """), {"limit": limit, "offset": offset}).mappings()
            return {"sources": [dict(row) for row in rows]}


@vinhgpt_ns.route("/vinhgpt/admin/sources/<string:source_id>/access")
class VinhGPTAdminSourceAccessResource(Resource):
    @vinhgpt_admin_required
    def put(self, source_id: str):
        """Set or change a source classification without broadening workspace sharing."""
        try:
            source_id = str(UUID(source_id))
        except ValueError:
            return {"success": False, "message": "Không tìm thấy tài liệu."}, 404
        body = request.get_json(silent=True)
        level = body.get("access_level") if isinstance(body, dict) else None
        if not isinstance(level, str) or level not in _ACCESS_LEVELS:
            return {"success": False, "message": "Mức truy cập tài liệu không hợp lệ."}, 400
        with db_session() as conn:
            result = conn.execute(text("""
                INSERT INTO vinhgpt_source_acl (source_id, access_level)
                SELECT id, :level FROM sources WHERE id = CAST(:source_id AS uuid) FOR KEY SHARE
                ON CONFLICT (source_id) DO UPDATE SET access_level = EXCLUDED.access_level, updated_at = now()
            """), {"source_id": source_id, "level": level})
            if not result.rowcount:
                return {"success": False, "message": "Không tìm thấy tài liệu."}, 404
            actor_id = request.decoded_token["sub"]
            AuthEventsRepository(conn).insert(
                actor_id, "vinhgpt_source_access_changed", target_id=None,
                metadata={"source_id": source_id, "access_level": level},
            )
        return {"success": True, "access_level": level}


@vinhgpt_ns.route("/vinhgpt/admin/users")
class VinhGPTAdminUsersResource(Resource):
    @vinhgpt_admin_required
    def get(self):
        """List users with a university role assignment."""
        with db_readonly() as conn:
            users = VinhGPTACLRepository(conn).list_roles()
            if settings.AUTH_TYPE == "local":
                names = dict(conn.execute(text("SELECT user_id, username FROM vinhgpt_local_accounts")).all())
                for user in users:
                    user["username"] = names.get(user["user_id"])
        return make_response(
            jsonify({"success": True, "users": users}),
            200,
        )

    @vinhgpt_admin_required
    def post(self):
        """Create a local university account without returning the password."""
        if settings.AUTH_TYPE != "local":
            return {"success": False, "message": "Hệ thống đang dùng nhà cung cấp danh tính bên ngoài."}, 409
        body = request.get_json(silent=True)
        body = body if isinstance(body, dict) else {}
        username = normalize_username(body.get("username"))
        password, role = body.get("password"), body.get("role")
        if username is None or not valid_new_password(password) or not isinstance(role, str):
            return {"success": False, "message": "Kiểm tra tên đăng nhập, mật khẩu và vai trò."}, 400
        if role not in VALID_UNIVERSITY_ROLES:
            return {"success": False, "message": "Vai trò không hợp lệ."}, 400
        try:
            with db_session() as conn:
                user_id = LocalAuthRepository(conn).create(username, password, role)
                AuthEventsRepository(conn).insert(
                    user_id, "vinhgpt_local_account_created", actor_id=request.decoded_token["sub"],
                )
        except IntegrityError as exc:
            if getattr(exc.orig, "sqlstate", None) != "23505":
                raise
            return {"success": False, "message": "Tên đăng nhập đã được sử dụng."}, 409
        return {"success": True, "user_id": user_id, "username": username, "university_role": role}, 201


@vinhgpt_ns.route("/vinhgpt/admin/users/<string:user_id>/active")
class VinhGPTAdminUserStatusResource(Resource):
    @vinhgpt_admin_required
    def put(self, user_id: str):
        """Lock or reopen a local person account and revoke sessions on lock."""
        if settings.AUTH_TYPE != "local":
            return {"success": False, "message": "Hãy quản lý trạng thái tại nhà cung cấp danh tính."}, 409
        body = request.get_json(silent=True)
        active = body.get("active") if isinstance(body, dict) else None
        if not isinstance(active, bool):
            return {"success": False, "message": "Trạng thái tài khoản không hợp lệ."}, 400
        actor_id = request.decoded_token["sub"]
        if user_id == actor_id and not active:
            return {"success": False, "message": "Bạn không thể tự khóa tài khoản đang sử dụng."}, 409
        with db_session() as conn:
            conn.execute(text("SELECT pg_advisory_xact_lock(hashtext('vinhgpt:role-admin'))"))
            if VinhGPTACLRepository(conn).get_role(actor_id) != "admin":
                return {"success": False, "message": "Cần quyền quản trị VinhUniGPT."}, 403
            user = UsersRepository(conn).get(user_id)
            local = conn.execute(
                text("SELECT 1 FROM vinhgpt_local_accounts WHERE user_id = :user_id"), {"user_id": user_id}
            ).scalar_one_or_none()
            if user is None or local is None:
                return {"success": False, "message": "Không tìm thấy tài khoản nội bộ."}, 404
            UsersRepository(conn).set_active(str(user["id"]), active)
            if not active:
                LocalAuthRepository(conn).revoke(user_id)
            AuthEventsRepository(conn).insert(
                user_id, "vinhgpt_local_account_enabled" if active else "vinhgpt_local_account_disabled",
                actor_id=actor_id,
            )
        return {"success": True, "active": active}


@vinhgpt_ns.route("/vinhgpt/admin/users/<string:user_id>/role")
class VinhGPTAdminUserRoleResource(Resource):
    @vinhgpt_admin_required
    def put(self, user_id):
        """Set a manual university role; it takes precedence over OIDC groups."""
        if is_principal_id(user_id):
            return make_response(
                jsonify({"success": False, "error": "not_a_person"}),
                409,
            )

        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            body = {}
        role = body.get("role")
        if not isinstance(role, str) or role not in VALID_UNIVERSITY_ROLES:
            return make_response(
                jsonify({
                    "success": False,
                    "error": "invalid_role",
                    "allowed_roles": sorted(VALID_UNIVERSITY_ROLES),
                }),
                400,
            )

        actor = getattr(request, "decoded_token", None) or {}
        actor_id = actor.get("sub")

        with db_session() as conn:
            if settings.AUTH_TYPE == "local":
                conn.execute(text("SELECT pg_advisory_xact_lock(hashtext('vinhgpt:role-admin'))"))
                if VinhGPTACLRepository(conn).get_role(actor_id) != "admin":
                    return {"success": False, "message": "Cần quyền quản trị VinhUniGPT."}, 403
                if user_id == actor_id and role != "admin":
                    return {"success": False, "message": "Bạn không thể tự hạ vai trò quản trị."}, 409
            user = UsersRepository(conn).get(user_id)
            if user is None:
                return make_response(
                    jsonify({"success": False, "error": "user_not_found"}),
                    404,
                )
            if user.get("kind", "user") != "user":
                return make_response(
                    jsonify({"success": False, "error": "not_a_person"}),
                    409,
                )
            if user.get("active") is False:
                return make_response(
                    jsonify({"success": False, "error": "account_disabled"}),
                    409,
                )

            repo = VinhGPTACLRepository(conn)
            current = repo.get_role_record(user_id)
            if (
                current
                and current["role"] == "admin"
                and role != "admin"
                and repo.count_users_with_role("admin") <= 1
            ):
                return make_response(
                    jsonify({"success": False, "error": "last_university_admin"}),
                    409,
                )

            change = repo.set_manual_role(user_id, role)
            if change:
                AuthEventsRepository(conn).insert(
                    user_id,
                    "vinhgpt_role_granted" if change == "granted" else "vinhgpt_role_changed",
                    ip=request.remote_addr,
                    user_agent=request.headers.get("User-Agent"),
                    metadata={
                        "target_user_id": user_id,
                        "role": role,
                        "source": "manual",
                    },
                    actor_id=actor_id,
                    target_id=user_id,
                )

        return make_response(
            jsonify({
                "success": True,
                "user_id": user_id,
                "university_role": role,
                "grant_source": "manual",
            }),
            200,
        )
