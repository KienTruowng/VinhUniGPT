"""Regression tests for the opt-in local authentication boundary."""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

import jwt
import pytest
from flask import Flask

from docsgpt.auth import handle_auth
from docsgpt.security import vinhgpt_local_auth as local_auth
from docsgpt.security.vinhgpt_local_auth import local_auth_bp
from docsgpt.security.vinhgpt_retrieval_guard import restrict_sources

_SHORT_TEST_PASSWORD = "aux"

@pytest.fixture()
def local_settings(monkeypatch):
    monkeypatch.setattr(local_auth.settings, "AUTH_TYPE", "local")
    monkeypatch.setattr(local_auth.settings, "JWT_SECRET_KEY", "testing-only-signing-key-for-local-auth")
    return local_auth.settings


def test_requires_local_session_and_validates_revocation(local_settings):
    expiry = datetime.now(timezone.utc) + timedelta(minutes=1)
    session_id = "a5dbed4c-f9e6-4b2c-a75a-de0813753d22"
    token = local_auth.encode_token("local:person", "sinhvien", session_id, expiry)
    request = SimpleNamespace(headers={"Authorization": f"Bearer {token}"})

    with patch.object(local_auth, "session_is_active", return_value=True):
        assert handle_auth(request)["sub"] == "local:person"
    with patch.object(local_auth, "session_is_active", return_value=False):
        assert handle_auth(request)["error"] == "token_revoked"

    old_token = jwt.encode({"sub": "local:person"}, local_settings.JWT_SECRET_KEY, algorithm="HS256")
    request.headers["Authorization"] = f"Bearer {old_token}"
    assert handle_auth(request)["error"] == "invalid_token"


def test_local_expiration_is_enforced(local_settings):
    token = local_auth.encode_token(
        "local:person",
        "sinhvien",
        "a5dbed4c-f9e6-4b2c-a75a-de0813753d22",
        datetime.now(timezone.utc) - timedelta(seconds=1),
    )
    request = SimpleNamespace(headers={"Authorization": f"Bearer {token}"})
    assert handle_auth(request)["error"] == "token_expired"


def test_local_login_is_disabled_in_existing_modes(local_settings, monkeypatch):
    app = Flask(__name__)
    app.register_blueprint(local_auth_bp)
    for mode in ("simple_jwt", "session_jwt", "oidc", None):
        monkeypatch.setattr(local_settings, "AUTH_TYPE", mode)
        response = app.test_client().post("/api/auth/local/login", json={"username": "sinhvien", "password": "wrong"})
        assert response.status_code == 404


def test_local_identity_permissions_and_password_lifecycle(pg_conn, local_settings, monkeypatch):
    from docsgpt.app import app
    from docsgpt.api.user import authz, vinhgpt
    from docsgpt.api.user.me import routes as me_routes
    from docsgpt.api.user.sources import upload
    from docsgpt.security import vinhgpt_authorization
    from docsgpt.storage.db.repositories.ingest_chunk_progress import IngestChunkProgressRepository
    from docsgpt.storage.db.repositories.sources import SourcesRepository
    from docsgpt.storage.db.repositories.vinhgpt_local_auth import LocalAuthRepository

    @contextmanager
    def connection():
        yield pg_conn

    for module in (local_auth, authz, vinhgpt, me_routes, upload, vinhgpt_authorization):
        for attr in ("db_session", "db_readonly"):
            if hasattr(module, attr):
                monkeypatch.setattr(module, attr, connection)
    monkeypatch.setattr(local_auth, "_login_budget", lambda _username: None)
    monkeypatch.setattr(local_settings, "VINHGPT_RUNTIME_PROFILE", "demo")
    repo = LocalAuthRepository(pg_conn)
    people = {"sinhvien": "student", "giaovien": "staff", "admin": "admin"}
    for username, role in people.items():
        repo.create(username, _SHORT_TEST_PASSWORD, role, demo=True)

    client = app.test_client()

    def sign_in(username, password=_SHORT_TEST_PASSWORD):
        return client.post("/api/auth/local/login", json={"username": username, "password": password})

    def get_headers(response):
        assert response.status_code == 200
        assert response.headers["Cache-Control"] == "no-store"
        return {"Authorization": f"Bearer {response.json['token']}"}

    monkeypatch.setattr(local_settings, "GOOGLE_API_KEY", "synthetic-credential")
    path = "/api/vinhgpt/admin/llm"
    for username in ("sinhvien", "giaovien", "admin"):
        headers = get_headers(sign_in(username))
        response = client.get("/api/vinhgpt/llm", headers=headers)
        assert response.status_code == 200
        assert response.json["gemini"]["status"] == "egressLocked"
        assert "synthetic-credential" not in response.get_data(as_text=True)
        assert "approved_question_hashes" not in response.json
        expected = 200 if username == "admin" else 403
        administrative = client.get(path, headers=headers)
        assert administrative.status_code == expected
        assert "synthetic-credential" not in administrative.get_data(as_text=True)
        assert client.put(path, headers=headers, json={"default_mode": "qwen"}).status_code == expected
        if username == "admin":
            assert administrative.json["gemini_models"][:2] == ["gemini-4-hydrogen", "gemini-3.5-flash-lite"]
            assert administrative.json["policy"]["gemini_model"] == "gemini-4-hydrogen"
            assert client.get("/api/vinhgpt/llm", headers=headers).json["default_mode"] == "qwen"
            assert client.put(path, headers=headers, json={"api_key": "rejected"}).status_code == 400

    assert sign_in("sinhvien", "incorrect").status_code == 401
    headers = {username: get_headers(sign_in(username)) for username in people}
    for username, role in people.items():
        me = client.get("/api/user/me", headers=headers[username])
        assert me.status_code == 200 and me.json["university_role"] == role
        assert me.json["name"] == username
        admin = client.get("/api/vinhgpt/admin/overview", headers=headers[username])
        assert admin.status_code == (200 if role == "admin" else 403)
        if role == "admin":
            assert admin.json["roles"] == {"admin": 1, "staff": 1, "student": 1}

    student = headers["sinhvien"]
    administrator = headers["admin"]
    student_id = repo.account("sinhvien")["user_id"]
    assert client.get("/api/vinhgpt/admin/users").status_code == 401
    assert client.get("/api/vinhgpt/admin/users", headers=student).status_code == 403
    users_path = "/api/vinhgpt/admin/users"
    assert client.get(f"{users_path}?q=VIEN&role=student&active=true", headers=administrator).json["users"][0][
        "user_id"
    ] == student_id
    assert client.get(f"{users_path}?q=sinh&role=staff", headers=administrator).json["users"] == []
    assert client.get(f"{users_path}?active=other", headers=administrator).status_code == 400
    edit_path = f"{users_path}/{student_id}"
    assert client.put(edit_path, headers=student, json={"username": "student-updated"}).status_code == 403
    assert client.put(edit_path, headers=administrator, json={"username": "giaovien"}).status_code == 409
    assert client.put(edit_path, headers=administrator, json={"username": "student-updated"}).status_code == 200
    assert client.get("/api/user/me", headers=student).status_code == 401
    assert sign_in("sinhvien").status_code == 401
    student = get_headers(sign_in("student-updated"))
    assert client.get("/api/user/me", headers=student).json["name"] == "student-updated"
    assert client.put(f"/api/vinhgpt/admin/users/{student_id}/role", headers=headers["giaovien"],
                      json={"role": "admin"}).status_code == 403
    assert client.post("/api/upload", headers=student, data={"name": "fixture"}).status_code == 403

    app_sources = SourcesRepository(pg_conn)
    private_source = app_sources.create("Tài liệu cá nhân", user_id=student_id)
    source = app_sources.create("Tài liệu kiểm thử", user_id=repo.account("admin")["user_id"])
    source_id = str(source["id"])
    IngestChunkProgressRepository(pg_conn).init_progress(source_id, 4)
    documents = client.get("/api/vinhgpt/admin/sources", headers=administrator).json["sources"]
    assert next(document for document in documents if document["id"] == source_id)["status"] == "processing"
    assert not any(document["id"] == str(private_source["id"]) for document in documents)
    assert client.put(f"/api/vinhgpt/admin/sources/{private_source['id']}/access", headers=administrator,
                      json={"access_level": "public"}).status_code == 404
    access_path = f"/api/vinhgpt/admin/sources/{source_id}/access"
    assert client.put(access_path, headers=administrator, json={"access_level": "admin_only"}).status_code == 200
    assert not vinhgpt_authorization.authorize_source(pg_conn, student_id, source_id)
    assert client.put(access_path, headers=administrator, json={"access_level": "public"}).status_code == 200
    assert not vinhgpt_authorization.authorize_source(pg_conn, student_id, source_id)

    password = "mot-mat-khau-moi"
    assert client.post("/api/auth/local/password", headers=student, json={
        "current_password": _SHORT_TEST_PASSWORD, "new_password": password,
    }).status_code == 200
    assert client.get("/api/user/me", headers=student).status_code == 401
    assert repo.account("student-updated")["password_hash"] != password
    assert sign_in("student-updated").status_code == 401
    new_session = get_headers(sign_in("student-updated", password))
    assert client.post("/api/auth/local/logout", headers=new_session).status_code == 200
    assert client.get("/api/user/me", headers=new_session).status_code == 401

    reset_path = f"{edit_path}/password"
    assert client.put(reset_path, headers=administrator, json={"password": "short"}).status_code == 400
    assert client.put(reset_path, headers=headers["giaovien"], json={"password": password}).status_code == 403
    student = get_headers(sign_in("student-updated", password))
    reset = "thu-nghiem-dat-lai-mat-khau"
    assert client.put(reset_path, headers=administrator, json={"password": reset}).status_code == 200
    assert client.get("/api/user/me", headers=student).status_code == 401
    assert sign_in("student-updated", password).status_code == 401
    assert sign_in("student-updated", reset).status_code == 200

    sessions_path = f"{edit_path}/sessions"
    new_student = get_headers(sign_in("student-updated", reset))
    second_student = get_headers(sign_in("student-updated", reset))
    assert client.delete(sessions_path, headers=headers["giaovien"]).status_code == 403
    assert client.delete(sessions_path, headers=administrator).status_code == 200
    assert client.get("/api/user/me", headers=new_student).status_code == 401
    assert client.get("/api/user/me", headers=second_student).status_code == 401
    assert sign_in("student-updated", reset).status_code == 200

    staff_id = repo.account("giaovien")["user_id"]
    staff_status = f"/api/vinhgpt/admin/users/{staff_id}/active"
    assert client.put(staff_status, headers=administrator, json={"active": False}).status_code == 200
    assert client.get("/api/user/me", headers=headers["giaovien"]).status_code == 401
    assert sign_in("giaovien").status_code == 401
    assert client.put(staff_status, headers=administrator, json={"active": True}).status_code == 200
    assert client.get("/api/user/me", headers=headers["giaovien"]).status_code == 401
    assert sign_in("giaovien").status_code == 200

    for profile in ("development", "production"):
        monkeypatch.setattr(local_settings, "VINHGPT_RUNTIME_PROFILE", profile)
        assert sign_in("admin").status_code == 401
        assert client.get("/api/user/me", headers=administrator).status_code == 401


def test_upstream_agent_scope_preserves_only_unclassified_documents(pg_conn, local_settings, monkeypatch):
    from sqlalchemy import text

    from docsgpt.storage.db.repositories.sources import SourcesRepository
    from docsgpt.storage.db.repositories.users import UsersRepository

    UsersRepository(pg_conn).upsert("document-owner")
    sources = SourcesRepository(pg_conn)
    unclassified = str(sources.create("Nguồn chia sẻ từ trước", user_id="document-owner")["id"])
    restricted = str(sources.create("Nguồn hạn chế", user_id="document-owner")["id"])
    pg_conn.execute(text("""
        INSERT INTO vinhgpt_source_acl (source_id, access_level)
        VALUES (CAST(:id AS uuid), 'admin_only')
    """), {"id": restricted})
    config = {"active_docs": [unclassified, restricted]}
    entries = [{"id": unclassified}, {"id": restricted}]

    result, chosen = restrict_sources(pg_conn, None, config, entries, legacy_agent_scope=True)
    assert result["active_docs"] == []
    assert chosen == []

    monkeypatch.setattr(local_settings, "AUTH_TYPE", "simple_jwt")
    result, chosen = restrict_sources(pg_conn, None, config, entries, legacy_agent_scope=True)
    assert result["active_docs"] == [unclassified]
    assert chosen == [{"id": unclassified}]
    assert restrict_sources(pg_conn, None, config, entries)[0]["active_docs"] == []
