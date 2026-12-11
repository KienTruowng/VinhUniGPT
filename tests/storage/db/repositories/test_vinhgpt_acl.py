"""Database tests for VinhUniGPT role provisioning and provenance."""

from docsgpt.storage.db.repositories.users import UsersRepository
from docsgpt.storage.db.repositories.vinhgpt_acl import VinhGPTACLRepository


def _repo(conn):
    return VinhGPTACLRepository(conn)


def _user(conn, user_id):
    UsersRepository(conn).upsert(user_id)


def test_default_role_is_inserted_once_and_does_not_overwrite_manual(pg_conn):
    _user(pg_conn, "vinhgpt-default")
    repo = _repo(pg_conn)

    assert repo.ensure_oidc_default_role("vinhgpt-default") is True
    assert repo.ensure_oidc_default_role("vinhgpt-default") is False
    assert repo.get_role_record("vinhgpt-default") == {
        "role": "student",
        "grant_source": "oidc_default",
    }

    assert repo.set_manual_role("vinhgpt-default", "staff") == "changed"
    assert repo.ensure_oidc_default_role("vinhgpt-default") is False
    assert repo.get_role_record("vinhgpt-default") == {
        "role": "staff",
        "grant_source": "manual",
    }


def test_oidc_role_reconcile_updates_only_oidc_grants(pg_conn):
    _user(pg_conn, "vinhgpt-oidc")
    repo = _repo(pg_conn)

    assert repo.reconcile_oidc_role(
        "vinhgpt-oidc", "staff", grant_source="oidc_group"
    ) == "granted"
    assert repo.reconcile_oidc_role(
        "vinhgpt-oidc", "staff", grant_source="oidc_group"
    ) is None
    assert repo.reconcile_oidc_role(
        "vinhgpt-oidc", "student", grant_source="oidc_default"
    ) == "changed"
    assert repo.get_role_record("vinhgpt-oidc") == {
        "role": "student",
        "grant_source": "oidc_default",
    }


def test_manual_role_always_wins_over_oidc_groups(pg_conn):
    _user(pg_conn, "vinhgpt-manual")
    repo = _repo(pg_conn)

    assert repo.set_manual_role("vinhgpt-manual", "admin") == "granted"
    assert repo.reconcile_oidc_role(
        "vinhgpt-manual", "student", grant_source="oidc_group"
    ) is None
    assert repo.get_role_record("vinhgpt-manual") == {
        "role": "admin",
        "grant_source": "manual",
    }


def test_manual_assignment_can_take_over_oidc_role(pg_conn):
    _user(pg_conn, "vinhgpt-takeover")
    repo = _repo(pg_conn)

    repo.reconcile_oidc_role(
        "vinhgpt-takeover", "staff", grant_source="oidc_group"
    )
    assert repo.set_manual_role("vinhgpt-takeover", "admin") == "changed"
    assert repo.get_role_record("vinhgpt-takeover") == {
        "role": "admin",
        "grant_source": "manual",
    }


def test_role_listing_and_counts(pg_conn):
    _user(pg_conn, "vinhgpt-list-student")
    _user(pg_conn, "vinhgpt-list-admin")
    repo = _repo(pg_conn)

    repo.ensure_oidc_default_role("vinhgpt-list-student")
    repo.set_manual_role("vinhgpt-list-admin", "admin")

    assert repo.count_users_with_role("admin") == 1
    listed = {row["user_id"]: row for row in repo.list_roles()}
    assert listed["vinhgpt-list-student"]["grant_source"] == "oidc_default"
    assert listed["vinhgpt-list-admin"]["grant_source"] == "manual"
