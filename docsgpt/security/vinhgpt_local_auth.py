"""Local VinhUniGPT login, password changes and persistent session checks."""

import logging
import re
import time
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import jwt
from flask import Blueprint, Response, jsonify, request
from redis.exceptions import RedisError
from werkzeug.security import check_password_hash, generate_password_hash

from docsgpt.cache import get_redis_instance
from docsgpt.core.settings import settings
from docsgpt.storage.db.repositories.auth_events import AuthEventsRepository
from docsgpt.storage.db.repositories.vinhgpt_local_auth import LocalAuthRepository
from docsgpt.storage.db.session import db_readonly, db_session

local_auth_bp = Blueprint("vinhgpt_local_auth", __name__, url_prefix="/api/auth/local")
logger = logging.getLogger(__name__)
_TOKEN_CONTEXT = "vinhgpt-local"
_USERNAME = re.compile(r"[a-z0-9][a-z0-9_.-]{2,63}", re.ASCII)
_DUMMY_HASH = generate_password_hash(uuid4().hex)


def allow_demo() -> bool:
    """Return whether demonstration accounts can be provisioned and used."""
    return settings.VINHGPT_RUNTIME_PROFILE in {"development", "demo"}


def normalize_username(value: object) -> str | None:
    """Normalize an accepted username to its unique stored spelling."""
    if not isinstance(value, str):
        return None
    username = value.strip().lower()
    return username if _USERNAME.fullmatch(username) else None


def valid_new_password(value: object) -> bool:
    """Enforce length bounds for administrator-set and replacement passwords."""
    return isinstance(value, str) and 12 <= len(value) <= 128


def encode_token(user_id: str, username: str, session_id: str, expires: datetime) -> str:
    """Sign an expiring local JWT tied to a specific persisted session."""
    return jwt.encode(
        {
            "sub": user_id, "name": username, "jti": session_id, "exp": expires,
            "iss": _TOKEN_CONTEXT, "aud": _TOKEN_CONTEXT,
        },
        settings.JWT_SECRET_KEY,
        algorithm="HS256",
    )


def session_is_active(user_id: str, session_id: str) -> bool:
    """Validate current account and session state in the canonical database."""
    with db_readonly() as conn:
        return LocalAuthRepository(conn).active_session(user_id, session_id, allow_demo=allow_demo())


def decode_token(token: str) -> dict:
    """Validate the exact token purpose, expiry and database session."""
    try:
        claims = jwt.decode(
            token, settings.JWT_SECRET_KEY, algorithms=["HS256"],
            issuer=_TOKEN_CONTEXT, audience=_TOKEN_CONTEXT,
            options={"require": ["exp", "jti", "sub", "iss", "aud"], "strict_aud": True},
        )
        session_id = str(UUID(claims["jti"]))
    except jwt.ExpiredSignatureError:
        return {"error": "token_expired", "message": "Phiên đăng nhập đã hết hạn."}
    except (jwt.InvalidTokenError, ValueError, TypeError):
        return {"error": "invalid_token", "message": "Phiên đăng nhập không hợp lệ."}
    try:
        if session_is_active(claims["sub"], session_id):
            return {"sub": claims["sub"], "name": claims.get("name"), "local_session_id": session_id}
    except Exception:
        logger.exception("Local session lookup failed")
        return {"error": "session_unavailable", "message": "Tạm thời không xác minh được phiên đăng nhập."}
    return {"error": "token_revoked", "message": "Phiên đăng nhập đã kết thúc."}


def _error(code: str, message: str, status: int) -> tuple[Response, int]:
    return jsonify({"success": False, "error": code, "message": message}), status


def _body() -> dict:
    value = request.get_json(silent=True)
    return value if isinstance(value, dict) else {}


def _login_budget(username: str) -> tuple[Response, int] | None:
    """Apply an atomic per-minute limit by account and source address."""
    try:
        cache = get_redis_instance()
        if cache is None:
            raise RedisError("Login rate limiter unavailable")
        minute = int(time.time() // 60)
        addr = request.remote_addr or "unknown"
        ip_key = f"vinhgpt:local:login:ip:{addr}:{minute}"
        user_key = f"vinhgpt:local:login:user:{username}:{minute}"
        with cache.pipeline() as operations:
            for key in (ip_key, user_key):
                operations.set(key, 0, nx=True, ex=120)
                operations.incr(key)
            _, ip_count, _, user_count = operations.execute()
        if ip_count > 30 or user_count > 8:
            response, status = _error("rate_limited", "Có quá nhiều lần thử. Vui lòng thử lại sau.", 429)
            response.headers["Retry-After"] = "60"
            return response, status
    except RedisError:
        logger.warning("Local login rate limiter unavailable", exc_info=True)
        return _error("login_unavailable", "Đăng nhập tạm thời gián đoạn. Vui lòng thử lại.", 503)
    return None


@local_auth_bp.post("/login")
def login() -> Response | tuple[Response, int]:
    """Authenticate a local user and return a JWT without caching credentials."""
    if settings.AUTH_TYPE != "local":
        return _error("not_found", "Không tìm thấy phương thức đăng nhập.", 404)
    body = _body()
    username = normalize_username(body.get("username"))
    password = body.get("password")
    invalid = ("invalid_credentials", "Tên đăng nhập hoặc mật khẩu không đúng.", 401)
    if username is None or not isinstance(password, str) or not 1 <= len(password) <= 128:
        return _error(*invalid)
    if limited := _login_budget(username):
        return limited

    with db_session() as conn:
        repo = LocalAuthRepository(conn)
        account = repo.account(username, lock=True)
        allowed = account and account["active"] and (allow_demo() or not account["is_demo"])
        password_hash = account["password_hash"] if allowed else _DUMMY_HASH
        if not check_password_hash(password_hash, password) or not allowed:
            return _error(*invalid)
        session_id = str(uuid4())
        expires = datetime.now(timezone.utc) + timedelta(seconds=settings.VINHGPT_LOCAL_SESSION_SECONDS)
        user_id = account["user_id"]
        repo.create_session(user_id, session_id, expires)
        AuthEventsRepository(conn).insert(user_id, "vinhgpt_local_login", ip=request.remote_addr)

    response = jsonify({"success": True, "token": encode_token(user_id, username, session_id, expires)})
    response.headers["Cache-Control"] = "no-store"
    return response


@local_auth_bp.post("/logout")
def logout() -> Response | tuple[Response, int]:
    """Revoke only the caller's current local session."""
    if settings.AUTH_TYPE != "local":
        return _error("not_found", "Không tìm thấy phương thức đăng xuất.", 404)
    claims = getattr(request, "decoded_token", None) or {}
    if not claims.get("local_session_id"):
        return _error("authentication_required", "Vui lòng đăng nhập.", 401)
    with db_session() as conn:
        LocalAuthRepository(conn).revoke(claims["sub"], claims["local_session_id"])
        AuthEventsRepository(conn).insert(claims["sub"], "vinhgpt_local_logout", ip=request.remote_addr)
    return jsonify({"success": True})


@local_auth_bp.post("/password")
def change_password() -> Response | tuple[Response, int]:
    """Change a local password after reauthentication and revoke all sessions."""
    if settings.AUTH_TYPE != "local":
        return _error("not_found", "Không tìm thấy chức năng đổi mật khẩu.", 404)
    claims = getattr(request, "decoded_token", None) or {}
    session_id = claims.get("local_session_id")
    if not session_id:
        return _error("authentication_required", "Vui lòng đăng nhập.", 401)
    body = _body()
    current, replacement = body.get("current_password"), body.get("new_password")
    if not isinstance(current, str) or not 1 <= len(current) <= 128:
        return _error("invalid_credentials", "Mật khẩu hiện tại không đúng.", 401)
    if not valid_new_password(replacement):
        return _error("invalid_password", "Mật khẩu mới phải có từ 12 đến 128 ký tự.", 400)
    if limited := _login_budget(claims["name"]):
        return limited
    with db_session() as conn:
        repo = LocalAuthRepository(conn)
        account = repo.account(claims["name"], lock=True)
        if not account or not repo.active_session(claims["sub"], session_id, allow_demo=allow_demo()):
            return _error("token_revoked", "Phiên đăng nhập đã kết thúc.", 401)
        if not check_password_hash(account["password_hash"], current):
            return _error("invalid_credentials", "Mật khẩu hiện tại không đúng.", 400)
        repo.change_password(claims["sub"], replacement)
        AuthEventsRepository(conn).insert(claims["sub"], "vinhgpt_local_password_changed", ip=request.remote_addr)
    return jsonify({"success": True})
