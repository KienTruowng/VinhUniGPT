"""Persistence for internal VinhUniGPT accounts and sessions."""

from datetime import datetime
from uuid import uuid4

from sqlalchemy import Connection, text
from werkzeug.security import generate_password_hash

from docsgpt.storage.db.repositories.users import UsersRepository
from docsgpt.storage.db.repositories.vinhgpt_acl import VinhGPTACLRepository


class LocalAuthRepository:
    """Store credentials separately from external identities and content."""

    def __init__(self, conn: Connection) -> None:
        self.conn = conn

    def account(self, username: str, *, lock: bool = False) -> dict | None:
        """Fetch credentials for a username, optionally locking the account and user rows."""
        lock_rows = " FOR UPDATE OF a, u" if lock else ""
        row = self.conn.execute(
            text("""
                SELECT a.*, u.active FROM vinhgpt_local_accounts a
                JOIN users u ON u.user_id = a.user_id
                WHERE a.username = :username
            """ + lock_rows),
            {"username": username},
        ).mappings().one_or_none()
        return dict(row) if row is not None else None

    def create(self, username: str, password: str, role: str, *, demo: bool = False) -> str:
        """Create an independent principal, hashed credential and university role."""
        user_id = f"vinh-local:{uuid4()}"
        password_hash = generate_password_hash(password)
        UsersRepository(self.conn).upsert(user_id)
        self.conn.execute(
            text("""
                INSERT INTO vinhgpt_local_accounts (user_id, username, password_hash, is_demo)
                VALUES (:user_id, :username, :password_hash, :demo)
            """),
            {"user_id": user_id, "username": username, "password_hash": password_hash, "demo": demo},
        )
        VinhGPTACLRepository(self.conn).set_manual_role(user_id, role)
        return user_id

    def username(self, user_id: str, *, lock: bool = False) -> str | None:
        """Look up a local account by its stable user ID."""
        lock_row = " FOR UPDATE" if lock else ""
        return self.conn.execute(
            text("SELECT username FROM vinhgpt_local_accounts WHERE user_id = :user_id" + lock_row),
            {"user_id": user_id},
        ).scalar_one_or_none()

    def rename(self, user_id: str, username: str) -> None:
        """Update the login name and revoke sessions carrying the previous name."""
        self.conn.execute(
            text("UPDATE vinhgpt_local_accounts SET username = :username WHERE user_id = :user_id"),
            {"user_id": user_id, "username": username},
        )
        self.revoke(user_id)

    def create_session(self, user_id: str, session_id: str, expires_at: datetime) -> None:
        """Create a session and prune this account's expired sessions."""
        self.conn.execute(
            text("DELETE FROM vinhgpt_local_sessions WHERE user_id = :user_id AND expires_at <= now()"),
            {"user_id": user_id},
        )
        self.conn.execute(
            text("""
                INSERT INTO vinhgpt_local_sessions (id, user_id, expires_at)
                VALUES (CAST(:session_id AS uuid), :user_id, :expires_at)
            """),
            {"session_id": session_id, "user_id": user_id, "expires_at": expires_at},
        )

    def active_session(self, user_id: str, session_id: str, *, allow_demo: bool) -> bool:
        """Check the persisted session and current account status."""
        return self.conn.execute(
            text("""
                SELECT 1 FROM vinhgpt_local_sessions s
                JOIN vinhgpt_local_accounts a ON a.user_id = s.user_id
                JOIN users u ON u.user_id = s.user_id
                WHERE s.id = CAST(:session_id AS uuid) AND s.user_id = :user_id
                  AND s.expires_at > now() AND u.active AND (:allow_demo OR NOT a.is_demo)
            """),
            {"session_id": session_id, "user_id": user_id, "allow_demo": allow_demo},
        ).scalar_one_or_none() is not None

    def revoke(self, user_id: str, session_id: str | None = None) -> None:
        """Revoke the current session or all sessions for an account."""
        self.conn.execute(
            text("""
                DELETE FROM vinhgpt_local_sessions
                WHERE user_id = :user_id AND (CAST(:session_id AS uuid) IS NULL OR id = CAST(:session_id AS uuid))
            """),
            {"session_id": session_id, "user_id": user_id},
        )

    def change_password(self, user_id: str, password: str) -> None:
        """Store a new hash and revoke all sessions in the same transaction."""
        self.conn.execute(
            text("UPDATE vinhgpt_local_accounts SET password_hash = :password_hash WHERE user_id = :user_id"),
            {"user_id": user_id, "password_hash": generate_password_hash(password)},
        )
        self.revoke(user_id)
