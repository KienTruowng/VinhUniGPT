"""University role administration for VinhUniGPT.

University roles are separate from DocsGPT's platform RBAC. Only a principal
whose active university role is ``admin`` can manage these assignments.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import UUID

from flask import jsonify, make_response, request
from flask_restx import Namespace, Resource
from kombu.exceptions import OperationalError
from pydantic import ValidationError
from redis import Redis
from redis.exceptions import RedisError
from sqlalchemy import Connection, String, func, select, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from docsgpt.api.user.resource_access import AccessDenied
from docsgpt.api.user.sources.access import denied_response, load_source
from docsgpt.core.settings import settings
from docsgpt.llm.university import (
    CONSENT_KEY, GEMINI_MODELS, GRANT_KEY, MODE_KEY, POLICY_KEY, UniversityLLMPolicy, UniversityUserAIUpdate,
    account_access, cloud_account_error, load_account_ai, load_policy, local_model, public_status,
)
from docsgpt.security.vinhgpt_authorization import vinhgpt_admin_required
from docsgpt.security.vinhgpt_local_auth import allow_demo, normalize_username, valid_new_password
from docsgpt.storage.db.models import (
    ingest_chunk_progress_table,
    sources_table,
    vinhgpt_library_proposals_table,
    vinhgpt_source_acl_table,
)
from docsgpt.storage.db.repositories.auth_events import AuthEventsRepository
from docsgpt.storage.db.repositories.admin_stats import AdminStatsRepository
from docsgpt.storage.db.repositories.app_metadata import AppMetadataRepository
from docsgpt.storage.db.repositories.sources import ingest_status_case
from docsgpt.storage.db.repositories.team_scope import TeamScopeRepository
from docsgpt.storage.db.repositories.users import UsersRepository
from docsgpt.storage.db.repositories.vinhgpt_acl import (
    VALID_UNIVERSITY_ROLES,
    VinhGPTACLRepository,
)
from docsgpt.storage.db.repositories.vinhgpt_local_auth import LocalAuthRepository
from docsgpt.storage.db.repositories.vinhgpt_library import reviewed_publication
from docsgpt.storage.db.session import db_readonly, db_session
from docsgpt.workspaces.principal import is_principal_id

vinhgpt_ns = Namespace(
    "vinhgpt",
    description="VinhUniGPT university identity and role management",
    path="/api",
)

_ACCESS_LEVELS = {"public", "staff_only", "admin_only"}


def _lock_local_admin(conn: Connection) -> bool:
    """Serialize account administration and recheck the caller before a write."""
    conn.execute(text("SELECT pg_advisory_xact_lock(hashtext('vinhgpt:role-admin'))"))
    claims = request.decoded_token
    actor_id = claims["sub"]
    return VinhGPTACLRepository(conn).get_role(actor_id) == "admin" and LocalAuthRepository(conn).active_session(
        actor_id, claims["local_session_id"], allow_demo=allow_demo(),
    )


def _admin_denied() -> tuple[dict, int]:
    """Return the same refusal for all local administration writes."""
    return {"success": False, "message": "Cần quyền quản trị VinhUniGPT."}, 403


def _university_user_id() -> str | None:
    """Return only a signed-in local or OIDC university user."""
    claims = getattr(request, "decoded_token", None) or {}
    if ((settings.AUTH_TYPE == "local" and claims.get("local_session_id"))
            or (settings.AUTH_TYPE == "oidc" and claims.get("oidc_sub"))):
        return claims.get("sub")
    return None


@vinhgpt_ns.route("/vinhgpt/admin/llm/sources/<uuid:source_id>")
class VinhGPTCloudDocumentApproval(Resource):
    """Review the version of a public library source before approving cloud context."""

    @vinhgpt_admin_required
    def get(self, source_id: UUID) -> tuple[dict, int]:
        """Return the current version and saved approval without revealing passage hashes."""
        from docsgpt.llm.university_source_approval import automatic_public_version, manifest, read_approval

        with db_readonly() as conn:
            try:
                current = manifest(conn, str(source_id))
            except (OSError, ValueError, KeyError):
                current = None
            state = read_approval(conn, str(source_id))
        version = current[0] if current else None
        if automatic_public_version(version) and not state.get("block_automatic"):
            state = {"status": "approved", "version": version, "automatic": True}
        return {"source_id": str(source_id), "version": version, "approval": state}, 200

    @vinhgpt_admin_required
    def put(self, source_id: UUID) -> tuple[dict, int]:
        """Approve the reviewed version or revoke approval without changing library access."""
        from docsgpt.llm.university_source_approval import manifest, write_approval

        body = request.get_json(silent=True)
        if not isinstance(body, dict) or type(body.get("approved")) is not bool:
            return {"code": "invalid_approval"}, 400
        with db_session() as conn:
            if settings.AUTH_TYPE == "local" and not _lock_local_admin(conn):
                return _admin_denied()
            actor = request.decoded_token["sub"]
            version = None
            if body["approved"]:
                try:
                    current = manifest(conn, str(source_id))
                except (OSError, ValueError, KeyError):
                    current = None
                if not current or current[0] != body.get("version"):
                    return {"code": "public_source_version_changed"}, 409
                version = current[0]
            status = write_approval(conn, str(source_id), actor, version)
            AuthEventsRepository(conn).insert(actor, "vinhgpt_gemini.document_approval", metadata={
                "source_id": str(source_id), "status": status["status"], "version": status.get("version"),
            })
        return {"source_id": str(source_id), "approval": status}, 200


@vinhgpt_ns.route("/vinhgpt/llm")
class VinhGPTChatModels(Resource):
    """Models shown to signed-in university chat users."""

    def get(self) -> tuple[dict, int]:
        """Return availability and selection policy with no secrets or approval hashes."""
        if not (user_id := _university_user_id()):
            return {"message": "Vui lòng đăng nhập bằng tài khoản VinhUniGPT."}, 401
        with db_readonly() as conn:
            return public_status(load_policy(conn), load_account_ai(conn, user_id)), 200

    def patch(self) -> tuple[dict, int]:
        """Persist the caller's own consent or default and return effective availability."""
        if not (user_id := _university_user_id()):
            return {"message": "Vui lòng đăng nhập bằng tài khoản VinhUniGPT."}, 401
        try:
            updates = UniversityUserAIUpdate.model_validate(request.get_json(silent=True)).model_dump(exclude_unset=True)
        except ValidationError:
            return {"message": "Tùy chọn mô hình không hợp lệ."}, 400
        with db_session() as conn:
            policy, account = load_policy(conn), load_account_ai(conn, user_id)
            if not account.role:
                return {"message": "Tài khoản chưa được cấp vai trò."}, 403
            changes = {}
            if "gemini_opt_in" in updates:
                permission = account_access(policy, account)
                if updates["gemini_opt_in"] and permission != "allowed":
                    return {"message": cloud_account_error(permission)}, 403
                changes[CONSENT_KEY] = updates["gemini_opt_in"]
            if "default_mode" in updates:
                if updates["default_mode"] is not None and not policy.user_selection:
                    return {"message": "Quản trị viên đã khóa lựa chọn mô hình."}, 403
                if updates["default_mode"] == "gemini" and not (
                    updates.get("gemini_opt_in", account.gemini_opt_in) and account_access(policy, account) == "allowed"
                ):
                    return {"message": "Cần bật Gemini Cloud và có quyền trước khi đặt làm mặc định."}, 403
                changes[MODE_KEY] = updates["default_mode"]
            if changes:
                if not UsersRepository(conn).set_vinhgpt_ai_preferences(user_id, changes):
                    return {"message": "Tài khoản hiện không khả dụng."}, 403
                AuthEventsRepository(conn).insert(user_id, "vinhgpt_ai.preferences_updated", metadata=updates)
            return public_status(policy, load_account_ai(conn, user_id)), 200


@vinhgpt_ns.route("/vinhgpt/llm/access/request")
class VinhGPTRequestGeminiAccess(Resource):
    """Request Gemini access under the administrator approval policy."""

    def post(self) -> tuple[dict, int]:
        """File an idempotent request without changing a grant or a revocation."""
        if not (user_id := _university_user_id()):
            return {"message": "Vui lòng đăng nhập bằng tài khoản VinhUniGPT."}, 401
        with db_session() as conn:
            policy, account = load_policy(conn), load_account_ai(conn, user_id)
            permission = account_access(policy, account)
            if permission not in {"approvalRequired", "approvalPending"} and not (
                permission == "accessDenied" and policy.access_mode == "admin_approval"
            ):
                return {"message": "Tài khoản hiện không thể gửi yêu cầu Gemini."}, 403
            if UsersRepository(conn).set_vinhgpt_ai_preferences(user_id, {GRANT_KEY: "pending"}, request_access=True):
                AuthEventsRepository(conn).insert(user_id, "vinhgpt_ai.access_requested")
            return public_status(policy, load_account_ai(conn, user_id)), 200


@vinhgpt_ns.route("/vinhgpt/admin/llm/access/<path:user_id>")
class VinhGPTAdminGeminiAccess(Resource):
    """Decide an account's cloud access with a server-side administrator check."""

    @vinhgpt_admin_required
    def put(self, user_id: str) -> tuple[dict, int]:
        """Grant, refuse or revoke a target user's access and append an audit event."""
        data = request.get_json(silent=True)
        access = data.get("access") if isinstance(data, dict) and set(data) == {"access"} else None
        if access not in ("granted", "denied", "revoked"):
            return {"message": "Quyết định cấp quyền Gemini không hợp lệ."}, 400
        actor_id = request.decoded_token["sub"]
        with db_session() as conn:
            if (settings.AUTH_TYPE == "local" and not _lock_local_admin(conn)
                    or VinhGPTACLRepository(conn).get_role(actor_id) != "admin"):
                return _admin_denied()
            target = load_account_ai(conn, user_id)
            if not target.role:
                return {"message": "Không tìm thấy tài khoản đang hoạt động."}, 404
            if access == "granted" and target.role not in load_policy(conn).gemini_roles:
                return {"message": "Vai trò của tài khoản chưa được phép dùng Gemini."}, 403
            updates = {GRANT_KEY: access}
            if access in ("denied", "revoked"):
                updates[CONSENT_KEY] = False
            if not UsersRepository(conn).set_vinhgpt_ai_preferences(user_id, updates):
                return {"message": "Tài khoản hiện không khả dụng."}, 404
            AuthEventsRepository(conn).insert(
                user_id, "vinhgpt_ai.access_decided", actor_id=actor_id, metadata={"access": access},
            )
            return {"access": access}, 200


@vinhgpt_ns.route("/vinhgpt/admin/llm")
class VinhGPTAdminChatModels(Resource):
    """University administrators manage the chat model policy stored in PostgreSQL."""

    @vinhgpt_admin_required
    def get(self) -> tuple[dict, int]:
        """Load editable policy and configuration status."""
        with db_readonly() as conn:
            policy = load_policy(conn)
        return {"policy": policy.model_dump(), "availability": public_status(policy), "gemini_models": GEMINI_MODELS}, 200

    @vinhgpt_admin_required
    def put(self) -> tuple[dict, int]:
        """Validate and atomically save a complete policy, never credentials."""
        try:
            policy = UniversityLLMPolicy.model_validate(request.get_json(silent=True))
        except ValidationError:
            return {"message": "Cấu hình không hợp lệ. Kiểm tra chế độ, mô hình và chuỗi SHA-256."}, 400
        if not policy.qwen_enabled:
            return {"message": "Giữ Qwen bật để xử lý dữ liệu nội bộ."}, 400
        with db_session() as conn:
            if settings.AUTH_TYPE == "local" and not _lock_local_admin(conn):
                return _admin_denied()
            if VinhGPTACLRepository(conn).get_role(request.decoded_token["sub"]) != "admin":
                return _admin_denied()
            conn.execute(text("SELECT pg_advisory_xact_lock(hashtext('vinhgpt:llm-policy'))"))
            previous = load_policy(conn)
            if policy.policy_version != previous.policy_version:
                return {"message": "Cấu hình AI đã đổi. Hãy tải lại trước khi lưu."}, 409
            if policy.gemini_model != previous.gemini_model:
                policy.gemini_accepted = False
            policy.policy_version += 1
            AppMetadataRepository(conn).set(POLICY_KEY, policy.model_dump_json())
            AuthEventsRepository(conn).insert(
                request.decoded_token["sub"], "vinhgpt_ai.policy_updated", target_id=None,
                metadata={
                    "version": policy.policy_version, "egress_mode": policy.egress_mode,
                    "access_mode": policy.access_mode, "gemini_enabled": policy.gemini_enabled,
                    "model": policy.gemini_model, "gemini_roles": policy.gemini_roles,
                    "public_questions_enabled": policy.public_questions_enabled,
                },
            )
        return {"policy": policy.model_dump(), "availability": public_status(policy), "gemini_models": GEMINI_MODELS}, 200


@vinhgpt_ns.route("/vinhgpt/admin/llm/check")
class VinhGPTCheckChatModels(Resource):
    """Explicit connectivity check using provider model metadata only."""

    @vinhgpt_admin_required
    def post(self) -> tuple[dict, int]:
        """Test whether the deployment can reach its configured model endpoints."""
        from docsgpt.llm.university import probe_providers

        with db_readonly() as conn:
            policy = load_policy(conn)
        return probe_providers(policy), 200


@vinhgpt_ns.route("/vinhgpt/admin/llm/lock")
class VinhGPTLockGemini(Resource):
    """Close the logical egress gate immediately without editing other settings."""

    @vinhgpt_admin_required
    def post(self) -> tuple[dict, int]:
        """Lock Gemini, preserve approvals and reject stale policy forms."""
        actor_id = request.decoded_token["sub"]
        with db_session() as conn:
            if (settings.AUTH_TYPE == "local" and not _lock_local_admin(conn)
                    or VinhGPTACLRepository(conn).get_role(actor_id) != "admin"):
                return _admin_denied()
            conn.execute(text("SELECT pg_advisory_xact_lock(hashtext('vinhgpt:llm-policy'))"))
            policy = load_policy(conn)
            if policy.egress_mode != "locked":
                policy.egress_mode = "locked"
                policy.policy_version += 1
                AppMetadataRepository(conn).set(POLICY_KEY, policy.model_dump_json())
                AuthEventsRepository(conn).insert(
                    actor_id, "vinhgpt_ai.egress_locked", target_id=None, metadata={"version": policy.policy_version},
                )
        return {"policy": policy.model_dump(), "availability": public_status(policy), "gemini_models": GEMINI_MODELS}, 200


@vinhgpt_ns.route("/vinhgpt/admin/llm/usage")
class VinhGPTAdminModelUsage(Resource):
    @vinhgpt_admin_required
    def get(self):
        """Return bounded model usage aggregates for authorized university administrators."""
        days = min(30, max(1, request.args.get("days", 7, type=int)))
        since = datetime.now(timezone.utc) - timedelta(days=days)
        with db_readonly() as conn:
            usage = AdminStatsRepository(conn).university_model_usage(
                since=since, models=[local_model(), *GEMINI_MODELS], local_only=settings.AUTH_TYPE == "local",
            )
        for model in usage:
            model["provider"] = "gemini" if model["model_id"] in GEMINI_MODELS else "qwen"
        response = make_response({"days": days, "models": usage})
        response.headers["Cache-Control"] = "private, no-store"
        return response


@vinhgpt_ns.route("/vinhgpt/admin/overview")
class VinhGPTAdminOverviewResource(Resource):
    @vinhgpt_admin_required
    def get(self):
        """Return real counts for university roles, document status and chat questions."""
        with db_readonly() as conn:
            params = {"local_only": settings.AUTH_TYPE == "local"}
            roles = dict(conn.execute(text("""
                SELECT r.role, count(*) FROM vinhgpt_user_roles r
                JOIN users u ON u.user_id = r.user_id
                LEFT JOIN vinhgpt_local_accounts a ON a.user_id = u.user_id
                WHERE u.kind = 'user' AND (NOT :local_only OR a.user_id IS NOT NULL)
                GROUP BY r.role
            """), params).all())
            state = func.coalesce(ingest_status_case(), "ready")
            documents = dict(conn.execute(
                select(state, func.count())
                .select_from(sources_table.outerjoin(
                    ingest_chunk_progress_table, ingest_chunk_progress_table.c.source_id == sources_table.c.id,
                ))
                .group_by(state)
            ).all())
            accounts = conn.execute(text("""
                SELECT count(*) FROM users u
                LEFT JOIN vinhgpt_local_accounts a ON a.user_id = u.user_id
                WHERE u.kind = 'user' AND (NOT :local_only OR a.user_id IS NOT NULL)
            """), params).scalar_one()
            questions = conn.execute(text("SELECT count(*) FROM conversation_messages WHERE prompt IS NOT NULL")).scalar_one()
            feedback = dict(conn.execute(text("""
                SELECT feedback->>'text', count(*) FROM conversation_messages
                WHERE feedback->>'text' IN ('like', 'dislike') GROUP BY feedback->>'text'
            """)).all())
        return {"accounts": accounts, "roles": roles, "documents": documents, "questions": questions,
                "feedback": feedback}


@vinhgpt_ns.route("/vinhgpt/admin/health")
class VinhGPTAdminHealth(Resource):
    @vinhgpt_admin_required
    def get(self) -> dict:
        """Probe the running data services without exposing endpoints, keys or member data."""
        from docsgpt.celery_init import celery

        status = {"postgres": False, "redis": False, "worker": False}
        try:
            with db_readonly() as conn:
                status["postgres"] = conn.execute(text("SELECT 1")).scalar_one() == 1
        except SQLAlchemyError:
            pass
        try:
            with Redis.from_url(settings.CACHE_REDIS_URL, socket_connect_timeout=1, socket_timeout=1) as client:
                status["redis"] = bool(client.ping())
        except (RedisError, ValueError):
            pass
        if status["redis"]:
            try:
                status["worker"] = bool(celery.control.ping(timeout=1.5))
            except (OperationalError, RedisError):
                pass
        return status


@vinhgpt_ns.route("/vinhgpt/admin/sources")
class VinhGPTAdminSourcesResource(Resource):
    @vinhgpt_admin_required
    def get(self):
        """List source metadata for university access administration."""
        limit = min(max(request.args.get("limit", default=25, type=int), 1), 100)
        offset = min(max(request.args.get("offset", default=0, type=int), 0), 2**31 - 1)
        query = request.args.get("q", "").strip().lower()[:128]
        sources, acl, progress = sources_table, vinhgpt_source_acl_table, ingest_chunk_progress_table
        stmt = select(
            sources.c.id.cast(String).label("id"), sources.c.name, acl.c.access_level,
            func.coalesce(ingest_status_case(), "ready").label("status"),
        ).select_from(
            sources.outerjoin(acl, acl.c.source_id == sources.c.id)
            .outerjoin(progress, progress.c.source_id == sources.c.id)
        )
        if query:
            stmt = stmt.where(func.strpos(func.lower(sources.c.name), query) > 0)
        stmt = stmt.order_by(sources.c.created_at.desc(), sources.c.id).limit(limit + 1).offset(offset)
        with db_readonly() as conn:
            actor = request.decoded_token["sub"]
            editable = [UUID(sid) for sid, mode in TeamScopeRepository(conn).visible_with_access(actor, "source").items()
                        if mode == "editor"]
            proposals = vinhgpt_library_proposals_table
            adopted = select(proposals.c.source_id).where(proposals.c.status == "approved")
            stmt = stmt.where((sources.c.user_id == actor) | sources.c.id.in_(editable)
                              | (acl.c.in_library & sources.c.id.in_(adopted)))
            rows = conn.execute(stmt.add_columns(
                acl.c.in_library, acl.c.library_metadata, sources.c.type,
                ((sources.c.user_id == actor) | sources.c.id.in_(editable)).label("can_reingest"),
            )).mappings().all()
            return {"sources": [dict(row) for row in rows[:limit]], "has_more": len(rows) > limit}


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
            if settings.AUTH_TYPE == "local" and not _lock_local_admin(conn):
                return _admin_denied()
            actor_id = request.decoded_token["sub"]
            if not reviewed_publication(conn, UUID(source_id)):
                try:
                    load_source(conn, source_id, actor_id, "edit")
                except AccessDenied as error:
                    return denied_response(error)
            result = conn.execute(text("""
                INSERT INTO vinhgpt_source_acl (source_id, access_level)
                SELECT id, :level FROM sources WHERE id = CAST(:source_id AS uuid) FOR KEY SHARE
                ON CONFLICT (source_id) DO UPDATE SET access_level = EXCLUDED.access_level, updated_at = now()
            """), {"source_id": source_id, "level": level})
            if not result.rowcount:
                return {"success": False, "message": "Không tìm thấy tài liệu."}, 404
            AuthEventsRepository(conn).insert(
                actor_id, "vinhgpt_source_access_changed", target_id=None,
                metadata={"source_id": source_id, "access_level": level},
            )
        return {"success": True, "access_level": level}


@vinhgpt_ns.route("/vinhgpt/admin/users")
class VinhGPTAdminUsersResource(Resource):
    @vinhgpt_admin_required
    def get(self):
        """Search university accounts and filter by role or activation."""
        query = request.args.get("q", "").strip()[:128]
        role = request.args.get("role")
        active = request.args.get("active")
        gemini_access = request.args.get("gemini_access")
        if role is not None and role not in VALID_UNIVERSITY_ROLES:
            return {"success": False, "message": "Vai trò không hợp lệ."}, 400
        if active not in {None, "true", "false"}:
            return {"success": False, "message": "Trạng thái tài khoản không hợp lệ."}, 400
        if gemini_access not in {None, "pending"}:
            return {"success": False, "message": "Bộ lọc quyền Gemini không hợp lệ."}, 400
        with db_readonly() as conn:
            users = VinhGPTACLRepository(conn).list_roles(
                query=query, role=role, active=None if active is None else active == "true",
                local_only=settings.AUTH_TYPE == "local",
                gemini_pending=gemini_access == "pending",
            )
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
                if not _lock_local_admin(conn):
                    return _admin_denied()
                with conn.begin_nested():
                    user_id = LocalAuthRepository(conn).create(username, password, role)
                AuthEventsRepository(conn).insert(
                    user_id, "vinhgpt_local_account_created", actor_id=request.decoded_token["sub"],
                )
        except IntegrityError as exc:
            if getattr(exc.orig, "sqlstate", None) != "23505":
                raise
            return {"success": False, "message": "Tên đăng nhập đã được sử dụng."}, 409
        return {"success": True, "user_id": user_id, "username": username, "university_role": role}, 201


@vinhgpt_ns.route("/vinhgpt/admin/users/<string:user_id>")
class VinhGPTAdminUserResource(Resource):
    @vinhgpt_admin_required
    def put(self, user_id: str) -> tuple[dict, int] | dict:
        """Rename a local login while retaining the account's ID and data."""
        if settings.AUTH_TYPE != "local":
            return {"success": False, "message": "Hãy chỉnh sửa tại nhà cung cấp danh tính."}, 409
        body = request.get_json(silent=True)
        username = normalize_username(body.get("username")) if isinstance(body, dict) else None
        if username is None:
            return {"success": False, "message": "Tên đăng nhập không hợp lệ."}, 400
        try:
            with db_session() as conn:
                if not _lock_local_admin(conn):
                    return _admin_denied()
                repo = LocalAuthRepository(conn)
                previous = repo.username(user_id, lock=True)
                if previous is None:
                    return {"success": False, "message": "Không tìm thấy tài khoản nội bộ."}, 404
                if previous != username:
                    with conn.begin_nested():
                        repo.rename(user_id, username)
                    AuthEventsRepository(conn).insert(
                        user_id, "vinhgpt_local_account_renamed", actor_id=request.decoded_token["sub"],
                    )
        except IntegrityError as exc:
            if getattr(exc.orig, "sqlstate", None) != "23505":
                raise
            return {"success": False, "message": "Tên đăng nhập đã được sử dụng."}, 409
        return {"success": True, "username": username}


@vinhgpt_ns.route("/vinhgpt/admin/users/<string:user_id>/password")
class VinhGPTAdminUserPasswordResource(Resource):
    @vinhgpt_admin_required
    def put(self, user_id: str) -> tuple[dict, int] | dict:
        """Set a replacement password and revoke every session for the account."""
        if settings.AUTH_TYPE != "local":
            return {"success": False, "message": "Hãy đặt lại mật khẩu tại nhà cung cấp danh tính."}, 409
        actor_id = request.decoded_token["sub"]
        if user_id == actor_id:
            return {"success": False, "message": "Hãy dùng chức năng đổi mật khẩu trong hồ sơ."}, 409
        body = request.get_json(silent=True)
        password = body.get("password") if isinstance(body, dict) else None
        if not valid_new_password(password):
            return {"success": False, "message": "Mật khẩu mới phải có từ 12 đến 128 ký tự."}, 400
        with db_session() as conn:
            if not _lock_local_admin(conn):
                return _admin_denied()
            repo = LocalAuthRepository(conn)
            if repo.username(user_id, lock=True) is None:
                return {"success": False, "message": "Không tìm thấy tài khoản nội bộ."}, 404
            repo.change_password(user_id, password)
            AuthEventsRepository(conn).insert(user_id, "vinhgpt_local_password_reset", actor_id=actor_id)
        return {"success": True}


@vinhgpt_ns.route("/vinhgpt/admin/users/<string:user_id>/sessions")
class VinhGPTAdminUserSessions(Resource):
    @vinhgpt_admin_required
    def delete(self, user_id: str) -> tuple[dict, int] | dict:
        """Revoke every local session for one account while retaining its password and role."""
        if settings.AUTH_TYPE != "local":
            return {"success": False, "message": "Hãy quản lý phiên tại nhà cung cấp danh tính."}, 409
        actor = request.decoded_token["sub"]
        if user_id == actor:
            return {"success": False, "message": "Hãy đăng xuất từ hồ sơ của bạn."}, 409
        with db_session() as conn:
            if not _lock_local_admin(conn):
                return _admin_denied()
            repo = LocalAuthRepository(conn)
            if repo.username(user_id, lock=True) is None:
                return {"success": False, "message": "Không tìm thấy tài khoản nội bộ."}, 404
            repo.revoke(user_id)
            AuthEventsRepository(conn).insert(user_id, "vinhgpt_local_sessions_revoked", actor_id=actor)
        return {"success": True}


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
            if not _lock_local_admin(conn):
                return _admin_denied()
            user = UsersRepository(conn).get(user_id)
            repo = LocalAuthRepository(conn)
            if user is None or repo.username(user_id) is None:
                return {"success": False, "message": "Không tìm thấy tài khoản nội bộ."}, 404
            UsersRepository(conn).set_active(str(user["id"]), active)
            if not active:
                repo.revoke(user_id)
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
                if not _lock_local_admin(conn):
                    return _admin_denied()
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
